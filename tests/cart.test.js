import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";

import app from "../app.js";
import User from "../models/user.js";

let mongoServer;
let user;
let userToken;
let itemId;

beforeAll(async () => {
  process.env.SECRET_KEY = "test-secret-key";

  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());

  await User.init();
});

beforeEach(async () => {
  await User.deleteMany({});

  user = await User.create({
    name: "Cart Test User",
    email: "cart@example.com",
    password: "test-hashed-password",
  });

  userToken = jwt.sign({ userId: user._id }, process.env.SECRET_KEY, {
    expiresIn: "1h",
  });

  itemId = new mongoose.Types.ObjectId().toString();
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

describe("Cart API", () => {
  it("should add a product to the cart", async () => {
    const response = await authenticatedRequest("post", "/api/cart/add").send({
      itemId,
      size: "500ml",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.cartData[itemId]["500ml"]).toBe(1);

    const updatedUser = await User.findById(user._id);

    expect(updatedUser.cartData[itemId]["500ml"]).toBe(1);
  });

  it("should increase quantity when the same product and size are added again", async () => {
    await authenticatedRequest("post", "/api/cart/add").send({
      itemId,
      size: "500ml",
    });

    const response = await authenticatedRequest("post", "/api/cart/add").send({
      itemId,
      size: "500ml",
    });

    expect(response.status).toBe(200);
    expect(response.body.cartData[itemId]["500ml"]).toBe(2);
  });

  it("should return the user's cart", async () => {
    await User.findByIdAndUpdate(user._id, {
      cartData: {
        [itemId]: {
          "500ml": 2,
        },
      },
    });

    const response = await authenticatedRequest("post", "/api/cart/get");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.cartData[itemId]["500ml"]).toBe(2);
  });

  it("should update product quantity in the cart", async () => {
    await User.findByIdAndUpdate(user._id, {
      cartData: {
        [itemId]: {
          "500ml": 1,
        },
      },
    });

    const response = await authenticatedRequest(
      "post",
      "/api/cart/update",
    ).send({
      itemId,
      size: "500ml",
      quantity: 5,
    });

    expect(response.status).toBe(200);
    expect(response.body.cartData[itemId]["500ml"]).toBe(5);
  });

  it("should reject zero or negative cart quantities", async () => {
    await User.findByIdAndUpdate(user._id, {
      cartData: {
        [itemId]: {
          "500ml": 1,
        },
      },
    });

    const response = await authenticatedRequest(
      "post",
      "/api/cart/update",
    ).send({
      itemId,
      size: "500ml",
      quantity: 0,
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });

  it("should remove a product size from the cart", async () => {
    await User.findByIdAndUpdate(user._id, {
      cartData: {
        [itemId]: {
          "500ml": 2,
          "1L": 1,
        },
      },
    });

    const response = await authenticatedRequest(
      "post",
      "/api/cart/remove",
    ).send({
      itemId,
      size: "500ml",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.cartData[itemId]["500ml"]).toBeUndefined();
    expect(response.body.cartData[itemId]["1L"]).toBe(1);
  });

  it("should reject cart requests without authentication", async () => {
    const response = await request(app).post("/api/cart/get");

    expect(response.status).toBe(401);
  });
});
