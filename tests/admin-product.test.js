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
import { MongoMemoryServer } from "mongodb-memory-server";

import app from "../app.js";
import Product from "../models/product.js";

let mongoServer;

vi.mock("cloudinary", () => ({
  v2: {
    uploader: {
      upload: vi.fn().mockResolvedValue({
        secure_url: "https://example.com/test-oil.jpg",
      }),
    },
  },
}));

beforeAll(async () => {
  process.env.SECRET_KEY = "test-secret-key";

  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await Product.init();
});

beforeEach(async () => {
  await Product.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe("Admin Product Authorization", () => {
  it("should reject product creation without an admin token", async () => {
    const response = await request(app).post("/api/products/add");

    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Not Authorized Login Again");
  });

  it("should reject an invalid admin token", async () => {
    const response = await request(app)
      .post("/api/products/add")
      .set("Cookie", "adminToken=invalid-token");

    expect(response.status).toBe(500);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Not Authorized");
  });

  it("should reject a user token without admin role", async () => {
    const userToken = jwt.sign(
      { userId: "123456789", role: "user" },
      process.env.SECRET_KEY,
    );

    const response = await request(app)
      .post("/api/products/add")
      .set("Cookie", `adminToken=${userToken}`);

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toBe("Invalid credentials");
  });

  it("should allow an admin to delete a product", async () => {
    // Create a product in the test database
    const product = await Product.create({
      name: "Test Coconut Oil",
      slug: "test-coconut-oil",
      description: "Test product description",
      price: 450,
      image: ["https://example.com/oil.jpg"],
      category: "Oils",
      subCategory: "Coconut Oil",
      sizes: ["500ml", "1L"],
      bestseller: true,
      date: Date.now(),
    });

    // Generate a valid admin JWT
    const adminToken = jwt.sign({ role: "admin" }, process.env.SECRET_KEY, {
      expiresIn: "1h",
    });

    const response = await request(app)
      .delete(`/api/products/${product._id}`)
      .set("Cookie", `adminToken=${adminToken}`);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("Product removed");

    // Verify product was actually deleted from MongoDB
    const deletedProduct = await Product.findById(product._id);

    expect(deletedProduct).toBeNull();
  });

  it("should allow an admin to create a product", async () => {
    const adminToken = jwt.sign({ role: "admin" }, process.env.SECRET_KEY, {
      expiresIn: "1h",
    });

    const response = await request(app)
      .post("/api/products/add")
      .set("Cookie", `adminToken=${adminToken}`)
      .field("name", "Test Coconut Oil")
      .field("description", "Pure cold pressed coconut oil")
      .field("price", "450")
      .field("category", "Oils")
      .field("subCategory", "Coconut Oil")
      .field("sizes", JSON.stringify(["500ml", "1L"]))
      .field("bestseller", "true")
      .attach("image1", Buffer.from("fake image content"), {
        filename: "test.jpg",
        contentType: "image/jpeg",
      });

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("Product Added");

    const product = await Product.findOne({
      slug: "test-coconut-oil",
    });

    expect(product).not.toBeNull();
    expect(product.name).toBe("Test Coconut Oil");
    expect(product.price).toBe(450);
    expect(product.bestseller).toBe(true);
    expect(product.sizes).toEqual(["500ml", "1L"]);
    expect(product.image).toContain("https://example.com/test-oil.jpg");
  });



it("should allow an admin to update a product", async () => {
  const product = await Product.create({
    name: "Original Coconut Oil",
    slug: "original-coconut-oil",
    description: "Original description",
    price: 400,
    image: ["https://example.com/original.jpg"],
    category: "Oils",
    subCategory: "Coconut Oil",
    sizes: ["500ml"],
    bestseller: false,
    date: Date.now(),
  });

  const adminToken = jwt.sign(
    { role: "admin" },
    process.env.SECRET_KEY,
    { expiresIn: "1h" }
  );

  const response = await request(app)
    .put(`/api/products/${product._id}`)
    .set("Cookie", `adminToken=${adminToken}`)
    .field("name", "Updated Coconut Oil")
    .field("description", "Updated description")
    .field("price", "550")
    .field("category", "Oils")
    .field("subCategory", "Coconut Oil")
    .field("sizes", JSON.stringify(["500ml", "1L"]))
    .field("bestseller", "true");

  expect(response.status).toBe(200);
  expect(response.body.success).toBe(true);

  const updatedProduct = await Product.findById(product._id);

  expect(updatedProduct.name).toBe("Updated Coconut Oil");
  expect(updatedProduct.price).toBe(550);
  expect(updatedProduct.description).toBe("Updated description");
  expect(updatedProduct.bestseller).toBe(true);
  expect(updatedProduct.sizes).toEqual(["500ml", "1L"]);

  // Existing image should be preserved
  expect(updatedProduct.image).toEqual([
    "https://example.com/original.jpg",
  ]);
});

it("should return 404 when updating a non-existing product", async () => {
  const adminToken = jwt.sign(
    { role: "admin" },
    process.env.SECRET_KEY,
    { expiresIn: "1h" }
  );

  const fakeId = new mongoose.Types.ObjectId();

  const response = await request(app)
    .put(`/api/products/${fakeId}`)
    .set("Cookie", `adminToken=${adminToken}`)
    .field("name", "Updated Oil")
    .field("description", "Updated description")
    .field("price", "550")
    .field("category", "Oils")
    .field("subCategory", "Coconut Oil")
    .field("sizes", JSON.stringify(["500ml"]))
    .field("bestseller", "true");

  expect(response.status).toBe(404);
  expect(response.body.success).toBe(false);
  expect(response.body.message).toBe("Product not found");
});




});
