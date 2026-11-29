import Razorpay from "razorpay";
import orderModel from "../models/order.js";
import User from "../models/user.js";
import crypto from "node:crypto";
let razorpayInstance;

const getRazorpayInstance = () => {
  if (razorpayInstance) {
    return razorpayInstance;
  }

  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_id || !key_secret) {
    throw new Error("Razorpay credentials are not configured");
  }

  razorpayInstance = new Razorpay({
    key_id,
    key_secret,
  });

  return razorpayInstance;
};
export const placeOrder = async (req, res) => {
  try {
    const { items, amount, address } = req.body;
    const userId = req.user._id.toString();
    const orderData = {
      userId,
      items,
      address,
      amount,
      paymentMethod: "COD",
      payment: false,
      date: Date.now(),
    };

    const newOrder = new orderModel(orderData);
    await newOrder.save();
    await User.findByIdAndUpdate(userId, { cartData: {} });

    res.json({ success: true, message: "Order Placed" });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error while placing order",
    });
  }
};

export const placeOrderRazorpay = async (req, res) => {
  let newOrder;

  try {
    const { items, amount, address } = req.body;
    const userId = req.user._id.toString();

    if (!items?.length || !amount || !address) {
      return res.status(400).json({
        success: false,
        message: "Invalid order details",
      });
    }

    // Create internal MongoDB order
    newOrder = await orderModel.create({
      userId,
      items,
      address,
      amount,
      paymentMethod: "Razorpay",
      payment: false,
      date: Date.now(),
    });

    const razorpay = getRazorpayInstance();

    const razorpayOrder = await razorpay.orders.create({
      amount: Math.round(amount * 100),
      currency: "INR",
      receipt: newOrder._id.toString(),
    });
    // Connect Razorpay order with MongoDB order
    newOrder.razorpayOrderId = razorpayOrder.id;
    await newOrder.save();

    return res.status(201).json({
      success: true,
      order: razorpayOrder,
    });
  } catch (error) {
    // Remove internal order if Razorpay order creation fails
    if (newOrder) {
      await orderModel.findByIdAndDelete(newOrder._id);
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create payment order",
    });
  }
};

export const verifyRazorpay = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body;

    const userId = req.user._id.toString();

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Payment details are required",
      });
    }

    // Find the order belonging to this customer
    const order = await orderModel.findOne({
      razorpayOrderId: razorpay_order_id,
      userId,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Prevent duplicate payment verification
    if (order.payment) {
      return res.status(409).json({
        success: false,
        message: "Payment already verified",
      });
    }

    // Generate expected Razorpay signature
    const generatedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    // Compare signatures safely
    const expected = Buffer.from(generatedSignature, "hex");
    const received = Buffer.from(razorpay_signature, "hex");

    if (
      expected.length !== received.length ||
      !crypto.timingSafeEqual(expected, received)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    // Verify payment status directly with Razorpay
    const razorpay = getRazorpayInstance();

    const paymentInfo = await razorpay.payments.fetch(razorpay_payment_id);
    if (
      paymentInfo.order_id !== razorpay_order_id ||
      paymentInfo.status !== "captured"
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment not captured",
      });
    }

    // Mark MongoDB order as paid
    order.payment = true;
    await order.save();

    // Clear customer's cart
    await User.findByIdAndUpdate(userId, {
      cartData: {},
    });

    return res.status(200).json({
      success: true,
      message: "Payment Successful",
    });
  } catch (error) {
    console.error("Razorpay verification error:", error);

    return res.status(500).json({
      success: false,
      message: "Payment verification failed",
    });
  }
};

export const allOrders = async (req, res) => {
  try {
    const orders = await orderModel.find({});

    if (orders.length <= 0) {
      console.log("no order found");
    }
    res.json({
      success: true,
      orders,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "could not fetch all orders",
      error,
    });
  }
};

export const userOrders = async (req, res) => {
  try {
    const userId = req.user._id.toString();
    const orders = await orderModel.find({ userId }).sort({ createdAt: -1 });

    if (!orders || orders.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No orders found",
      });
    }

    res.json({
      success: true,
      orders,
    });
  } catch (error) {
    console.log(error);

    return res.status(500).json({
      success: false,
      message: "Could not fetch your orders",
      error,
    });
  }
};
export const orderStatus = async (req, res) => {
  try {
    const { orderId, status } = req.body;

    if (!orderId || !status) {
      return res.status(400).json({
        success: false,
        message: "Order ID and status are required",
      });
    }

    const updatedOrder = await orderModel.findByIdAndUpdate(
      orderId,
      { status },
      { new: true, runValidators: true },
    );

    if (!updatedOrder) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Order status updated",
      order: updatedOrder,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to update order status",
    });
  }
};
