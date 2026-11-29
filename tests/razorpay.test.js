import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";

import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";

// Mock Razorpay before importing the application
const razorpayMocks = vi.hoisted(() => ({
  createOrder: vi.fn(),
  fetchOrder: vi.fn(),
  fetchPayment: vi.fn(),
}));

vi.mock("razorpay", () => {
  return {
    default: class RazorpayMock {
      constructor() {
        return {
          orders: {
            create: razorpayMocks.createOrder,
            fetch: razorpayMocks.fetchOrder,
          },
          payments: {
            fetch: razorpayMocks.fetchPayment,
          },
        };
      }
    },
  };
});

import app from "../app.js";
import User from "../models/user.js";
import Order from "../models/order.js";

let mongoServer;
let user;
let userToken;

const SECRET = "test-secret-key";
const RAZORPAY_SECRET = "test-razorpay-secret";

const payload = {
  items: [
    {
      _id: "507f1f77bcf86cd799439011",
      name: "Coconut Oil",
      price: 450,
      quantity: 2,
      size: "500ml",
    },
  ],
  amount: 900,
  address: {
    firstName: "Test",
    lastName: "User",
    street: "Test Street",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    phone: "9999999999",
  },
};

beforeAll(async () => {
  process.env.SECRET_KEY = SECRET;

  // Add this test-only key
  process.env.RAZORPAY_KEY_ID = "test_razorpay_key";

  process.env.RAZORPAY_KEY_SECRET = RAZORPAY_SECRET;

  mongoServer = await MongoMemoryServer.create();

  await mongoose.connect(mongoServer.getUri());

  await User.init();
  await Order.init();
});

beforeEach(async () => {
  await User.deleteMany({});
  await Order.deleteMany({});

  vi.clearAllMocks();

  user = await User.create({
    name: "Payment Test User",
    email: "payment@example.com",
    password: "test-password",
    cartData: {
      "507f1f77bcf86cd799439011": {
        "500ml": 2,
      },
    },
  });

  userToken = jwt.sign({ userId: user._id }, SECRET, { expiresIn: "1h" });

  razorpayMocks.createOrder.mockResolvedValue({
    id: "order_razorpay_123",
    amount: 90000,
    currency: "INR",
    status: "created",
  });

  razorpayMocks.fetchPayment.mockResolvedValue({
    id: "pay_123",
    order_id: "order_razorpay_123",
    status: "captured",
  });
});

afterAll(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

const authenticatedRequest = (method, url) =>
  request(app)[method](url).set("Cookie", `token=${userToken}`);

const generateSignature = (orderId, paymentId) => {
  return crypto
    .createHmac("sha256", RAZORPAY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
};

// Create Razorpay order

describe("Razorpay - Create Order API", () => {
  it("should create a Razorpay order successfully", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/order/razorpay",
    ).send(payload);

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);

    expect(razorpayMocks.createOrder).toHaveBeenCalledWith({
      amount: 90000,
      currency: "INR",
      receipt: expect.any(String),
    });

    const savedOrder = await Order.findOne({
      userId: user._id.toString(),
    });

    expect(savedOrder).not.toBeNull();
    expect(savedOrder.razorpayOrderId).toBe("order_razorpay_123");
    expect(savedOrder.payment).toBe(false);
  });

  it("should reject unauthenticated requests", async () => {
    const response = await request(app)
      .post("/api/order/razorpay")
      .send(payload);

    expect(response.status).toBe(401);
  });

  it("should remove MongoDB order if Razorpay creation fails", async () => {
    razorpayMocks.createOrder.mockRejectedValue(
      new Error("Razorpay unavailable"),
    );

    const response = await authenticatedRequest(
      "post",
      "/api/order/razorpay",
    ).send(payload);

    expect(response.status).toBe(500);

    const savedOrder = await Order.findOne({
      userId: user._id.toString(),
    });

    expect(savedOrder).toBeNull();
  });
});

// Verify Razorpay payment

describe("Razorpay - Verify Payment API", () => {
  let paymentOrder;

  beforeEach(async () => {
    paymentOrder = await Order.create({
      userId: user._id.toString(),
      items: payload.items,
      amount: 900,
      address: payload.address,
      paymentMethod: "Razorpay",
      payment: false,
      razorpayOrderId: "order_razorpay_123",
      date: Date.now(),
    });
  });

  it("should verify a successful payment", async () => {
    const paymentId = "pay_123";

    const signature = generateSignature("order_razorpay_123", paymentId);

    const response = await authenticatedRequest(
      "post",
      "/api/order/verify",
    ).send({
      razorpay_order_id: "order_razorpay_123",
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    const updatedOrder = await Order.findById(paymentOrder._id);

    expect(updatedOrder.payment).toBe(true);

    const updatedUser = await User.findById(user._id);

    expect(updatedUser.cartData).toEqual({});

    expect(razorpayMocks.fetchPayment).toHaveBeenCalledWith(paymentId);
  });

  it("should reject an invalid payment signature", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/order/verify",
    ).send({
      razorpay_order_id: "order_razorpay_123",
      razorpay_payment_id: "pay_123",
      razorpay_signature: "invalid-signature",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);

    const unchangedOrder = await Order.findById(paymentOrder._id);

    expect(unchangedOrder.payment).toBe(false);
    expect(razorpayMocks.fetchPayment).not.toHaveBeenCalled();
  });

  it("should reject another user's payment order", async () => {
    const anotherUser = await User.create({
      name: "Another User",
      email: "another@example.com",
      password: "test-password",
    });

    const anotherUserToken = jwt.sign({ userId: anotherUser._id }, SECRET, {
      expiresIn: "1h",
    });

    const response = await request(app)
      .post("/api/order/verify")
      .set("Cookie", `token=${anotherUserToken}`)
      .send({
        razorpay_order_id: "order_razorpay_123",
        razorpay_payment_id: "pay_123",
        razorpay_signature: generateSignature("order_razorpay_123", "pay_123"),
      });

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
  });

  it("should reject duplicate payment verification", async () => {
    paymentOrder.payment = true;
    await paymentOrder.save();

    const response = await authenticatedRequest(
      "post",
      "/api/order/verify",
    ).send({
      razorpay_order_id: "order_razorpay_123",
      razorpay_payment_id: "pay_123",
      razorpay_signature: generateSignature("order_razorpay_123", "pay_123"),
    });

    expect(response.status).toBe(409);
    expect(response.body.success).toBe(false);

    expect(razorpayMocks.fetchPayment).not.toHaveBeenCalled();
  });

  it("should reject unauthenticated verification", async () => {
    const response = await request(app).post("/api/order/verify").send({
      razorpay_order_id: "order_razorpay_123",
      razorpay_payment_id: "pay_123",
      razorpay_signature: "some-signature",
    });

    expect(response.status).toBe(401);
  });
});
