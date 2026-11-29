import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../app.js";

describe("Health Check API", () => {
  it("should return API is running", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);

    expect(response.body).toEqual({
      message: "API is running",
    });
  });
});
