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
let adminToken;
let userToken;
let order;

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
    name: "Test User",
    email: "user@example.com",
    password: "test-password",
  });

  userToken = jwt.sign({ userId: user._id }, process.env.SECRET_KEY, {
    expiresIn: "1h",
  });

  adminToken = jwt.sign({ role: "admin" }, process.env.SECRET_KEY, {
    expiresIn: "1h",
  });

  order = await Order.create({
    userId: user._id.toString(),
    items: [
      {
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
    status: "Order Placed",
    paymentMethod: "COD",
    payment: false,
    date: Date.now(),
  });
});

afterAll(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

const adminRequest = (method, url) =>
  request(app)[method](url).set("Cookie", `adminToken=${adminToken}`);

const userRequest = (method, url) =>
  request(app)[method](url).set("Cookie", `token=${userToken}`);

// 1. Fetch all orders

describe("Admin - Get All Orders API", () => {
  it("should allow admin to fetch all orders", async () => {
    const response = await adminRequest("post", "/api/order/all-orders");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.orders).toHaveLength(1);
  });

  it("should reject requests without admin authentication", async () => {
    const response = await request(app).post("/api/order/all-orders");

    expect([401, 403]).toContain(response.status);
  });

  it("should reject normal users", async () => {
    const response = await userRequest("post", "/api/order/all-orders");

    expect([401, 403]).toContain(response.status);
  });
});

// 2. Update order status

describe("Admin - Update Order Status API", () => {
  it("should allow admin to update order status", async () => {
    const response = await adminRequest("post", "/api/order/status").send({
      orderId: order._id.toString(),
      status: "Shipped",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    const updatedOrder = await Order.findById(order._id);

    expect(updatedOrder.status).toBe("Shipped");
  });

  it("should reject normal users updating order status", async () => {
    const response = await userRequest("post", "/api/order/status").send({
      orderId: order._id.toString(),
      status: "Shipped",
    });

    expect([401, 403]).toContain(response.status);

    const unchangedOrder = await Order.findById(order._id);

    expect(unchangedOrder.status).toBe("Order Placed");
  });

  it("should reject unauthenticated requests", async () => {
    const response = await request(app).post("/api/order/status").send({
      orderId: order._id.toString(),
      status: "Shipped",
    });

    expect([401, 403]).toContain(response.status);
  });

  it("should return 404 when order does not exist", async () => {
    const response = await adminRequest("post", "/api/order/status").send({
      orderId: new mongoose.Types.ObjectId().toString(),
      status: "Shipped",
    });

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
  });
});
