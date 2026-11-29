import { InvalidEventError } from "../../event-runtime/src/guards.js";

/**
 * `runEvent` only preserves structured codes for InvalidEventError. Importing
 * that class from the runtime source keeps missing capabilities visible as
 * `RunResult.error.code === "HOST_CAPABILITY_MISSING"` instead of HOST_ERROR.
 */
export function capabilityMissing(capability: string): never {
  throw new InvalidEventError(
    "HOST_CAPABILITY_MISSING",
    `RPGJS 适配层缺少 ${capability}，教师内容未执行`,
    "$.host",
  );
}
