import { ApiError } from "./api.ts";

/** Whether to read again after `count` failures. A refusal won't change on retry; a dropped connection might. */
export const retryRead = (count: number, error: Error): boolean => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2;
