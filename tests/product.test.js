import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

import request from "supertest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import app from "../app.js";
import Product from "../models/product.js";

let mongoServer;

beforeAll(async () => {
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

const sampleProduct = {
  name: "Cold Pressed Coconut Oil",
  slug: "cold-pressed-coconut-oil",
  description: "Pure cold pressed coconut oil",
  price: 450,
  image: ["https://example.com/coconut-oil.jpg"],
  category: "Oils",
  subCategory: "Coconut Oil",
  sizes: ["500ml", "1L"],
  bestseller: true,
  date: Date.now(),
};

describe("Product API", () => {
  it("should return all products", async () => {
    await Product.create(sampleProduct);

    const response = await request(app).get("/api/products/list");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.products).toHaveLength(1);
    expect(response.body.products[0].name).toBe("Cold Pressed Coconut Oil");
  });

  it("should return a single product using its slug", async () => {
    await Product.create(sampleProduct);

    const response = await request(app).get(
      "/api/products/cold-pressed-coconut-oil",
    );

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.singleProduct.name).toBe("Cold Pressed Coconut Oil");
    expect(response.body.singleProduct.slug).toBe("cold-pressed-coconut-oil");
  });

  it("should handle a product that does not exist", async () => {
    const response = await request(app).get(
      "/api/products/non-existing-product",
    );

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe("product not found");
  });
});
