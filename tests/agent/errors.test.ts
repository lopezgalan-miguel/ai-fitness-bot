import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";
import { CREDIT_EXHAUSTED_REPLY, GENERIC_ERROR_REPLY, userFacingError } from "../../src/agent/errors.ts";

function apiError(statusCode: number, responseBody: string) {
  return new APICallError({
    message: "request failed",
    url: "https://api.example.test/v1/messages",
    requestBodyValues: {},
    statusCode,
    responseBody,
  });
}

describe("userFacingError", () => {
  it("recognises a 402 as exhausted credit", () => {
    expect(userFacingError(apiError(402, "{}"))).toBe(CREDIT_EXHAUSTED_REPLY);
  });

  it("recognises Anthropic's low credit balance message", () => {
    const body = '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}';
    expect(userFacingError(apiError(400, body))).toBe(CREDIT_EXHAUSTED_REPLY);
  });

  it("looks inside a RetryError", () => {
    const error = new RetryError({ message: "retries", reason: "maxRetriesExceeded", errors: [apiError(402, "{}")] });
    expect(userFacingError(error)).toBe(CREDIT_EXHAUSTED_REPLY);
  });

  it("falls back to a generic notice for anything else", () => {
    expect(userFacingError(apiError(500, "{}"))).toBe(GENERIC_ERROR_REPLY);
    expect(userFacingError(new Error("boom"))).toBe(GENERIC_ERROR_REPLY);
  });

  it("writes both notices in Spanish", () => {
    expect(CREDIT_EXHAUSTED_REPLY).toMatch(/crédito/);
    expect(GENERIC_ERROR_REPLY).toMatch(/error/i);
  });
});
