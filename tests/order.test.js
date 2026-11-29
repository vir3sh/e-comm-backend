import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";

import app from "../app.js";
import User from "../models/user.js";
import Order from "../models/order.js";

let mongoServer;
let user;
let userToken;

beforeAll(async () => {
  process.env.SECRET_KEY = "test-secret-key";

  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());

  await User.init();
  await Order.init();
});

beforeEach(async () => {
  await User.deleteMany({});
  await Order.deleteMany({});

  user = await User.create({
    name: "Order Test User",
    email: "order@example.com",
    password: "test-hashed-password",
    cartData: {
      "507f1f77bcf86cd799439011": {
        "500ml": 2,
      },
    },
  });

  userToken = jwt.sign({ userId: user._id }, process.env.SECRET_KEY, {
    expiresIn: "1h",
  });
});

afterAll(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

const authenticatedRequest = (method, url) => {
  return request(app)[method](url).set("Cookie", `token=${userToken}`);
};

const orderPayload = {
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

describe("COD Order API", () => {
  it("should create a COD order successfully", async () => {
    const response = await authenticatedRequest(
      "post",
      "/api/order/place",
    ).send(orderPayload);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("Order Placed");

    const order = await Order.findOne({
      userId: user._id.toString(),
    });

    expect(order).not.toBeNull();
    expect(order.paymentMethod).toBe("COD");
    expect(order.payment).toBe(false);
    expect(order.amount).toBe(900);
    expect(order.items).toHaveLength(1);

    // Verify the customer's cart was cleared
    const updatedUser = await User.findById(user._id);

    expect(updatedUser.cartData).toEqual({});
  });

  it("should reject order creation without authentication", async () => {
    const response = await request(app)
      .post("/api/order/place")
      .send(orderPayload);

    expect(response.status).toBe(401);
  });
});

describe("Customer Order History API", () => {
  it("should return orders belonging to the logged-in user", async () => {
    await Order.create({
      userId: user._id.toString(),
      ...orderPayload,
      paymentMethod: "COD",
      payment: false,
      date: Date.now(),
    });

    const response = await authenticatedRequest("post", "/api/order/my-orders");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.orders).toHaveLength(1);
    expect(response.body.orders[0].userId).toBe(user._id.toString());
  });

  it("should not return another user's orders", async () => {
    const anotherUser = await User.create({
      name: "Another User",
      email: "another@example.com",
      password: "test-password",
    });

    await Order.create({
      userId: anotherUser._id.toString(),
      ...orderPayload,
      paymentMethod: "COD",
      payment: false,
      date: Date.now(),
    });

    const response = await authenticatedRequest("post", "/api/order/my-orders");

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("No orders found");
  });
});
