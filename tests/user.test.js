import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import bcrypt from "bcryptjs";
import app from "../app.js";
import User from "../models/user.js";
import jwt from "jsonwebtoken";
let mongoServer;

beforeAll(async () => {
  // Secret used by JWT during registration
  process.env.SECRET_KEY = "test-secret-key";

  // Start temporary MongoDB
  mongoServer = await MongoMemoryServer.create();

  // Connect Mongoose to temporary database
  await mongoose.connect(mongoServer.getUri());

  // Ensure indexes, including unique email, are created
  await User.init();
});

beforeEach(async () => {
  // Clean users before every test
  await User.deleteMany({});
});

afterAll(async () => {
  // Disconnect and stop temporary MongoDB
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe("User Registration API", () => {
  it("should register a new user successfully", async () => {
    const response = await request(app).post("/api/user/").send({
      name: "Test User",
      email: "test@example.com",
      password: "Password123",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("User Created");

    // Verify user was actually saved in MongoDB
    const user = await User.findOne({
      email: "test@example.com",
    }).select("+password");

    expect(user).not.toBeNull();
    expect(user.name).toBe("Test User");

    // Verify password was hashed
    expect(user.password).not.toBe("Password123");
  });

  it("should reject registration when required fields are missing", async () => {
    const response = await request(app).post("/api/user/").send({
      email: "test@example.com",
      password: "Password123",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });

  it("should reject duplicate email registration", async () => {
    await User.create({
      name: "Existing User",
      email: "test@example.com",
      password: "hashed-password",
    });

    const response = await request(app).post("/api/user/").send({
      name: "Another User",
      email: "test@example.com",
      password: "Password123",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("User already exist");
  });
});

describe("User Login API", () => {
  beforeEach(async () => {
    const hashedPassword = await bcrypt.hash("Password123", 10);

    await User.create({
      name: "Test User",
      email: "login@example.com",
      password: hashedPassword,
    });
  });

  it("should log in a user with valid credentials", async () => {
    const response = await request(app).post("/api/user/login").send({
      email: "login@example.com",
      password: "Password123",
    });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    // Check whether the authentication cookie was created
    expect(response.headers["set-cookie"]).toBeDefined();

    const cookies = response.headers["set-cookie"].join("; ");
    expect(cookies).toContain("token=");
    expect(cookies.toLowerCase()).toContain("httponly");
  });

  it("should reject an incorrect password", async () => {
    const response = await request(app).post("/api/user/login").send({
      email: "login@example.com",
      password: "WrongPassword",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });

  it("should reject an email that does not exist", async () => {
    const response = await request(app).post("/api/user/login").send({
      email: "unknown@example.com",
      password: "Password123",
    });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
  });
});

describe("Protected User API", () => {
  let user;

  beforeEach(async () => {
    const hashedPassword = await bcrypt.hash("Password123", 10);

    user = await User.create({
      name: "Protected Test User",
      email: "protected@example.com",
      password: hashedPassword,
    });
  });

  it("should reject a request without a token", async () => {
    const response = await request(app).get("/api/user/me");

    expect(response.status).toBe(401);
  });

  it("should reject an invalid token", async () => {
    const response = await request(app)
      .get("/api/user/me")
      .set("Cookie", "token=invalid-token");

    expect(response.status).toBe(401);
  });

  it("should return user details with a valid token", async () => {
    const token = jwt.sign({ userId: user._id }, process.env.SECRET_KEY, {
      expiresIn: "7d",
    });

    const response = await request(app)
      .get("/api/user/me")
      .set("Cookie", `token=${token}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.user.email).toBe("protected@example.com");
    expect(response.body.user.name).toBe("Protected Test User");

    // Password must never be returned
    expect(response.body.user.password).toBeUndefined();
  });
});

describe("User Logout API", () => {
  it("should clear the authentication cookie", async () => {
    const response = await request(app).post("/api/user/logout");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);

    // Verify that the server sends a cookie-clearing header
    expect(response.headers["set-cookie"]).toBeDefined();

    const cookies = response.headers["set-cookie"].join("; ");
    expect(cookies).toContain("token=");
  });
});
