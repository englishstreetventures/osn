import { Data } from "effect";

export class InvalidCustomerRef extends Data.TaggedError("InvalidCustomerRef")<{
  readonly reason: "issuer" | "org_id";
  readonly message: string;
}> {}

export interface CustomerRefParts {
  readonly issuer: string;
  readonly orgId: string;
}

function isOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && url.origin === value;
}

function check(issuer: string, orgId: string): CustomerRefParts {
  if (!isOrigin(issuer)) {
    throw new InvalidCustomerRef({ reason: "issuer", message: "the issuer is not an origin" });
  }
  if (orgId === "" || orgId.includes(":") || orgId.trim() !== orgId) {
    throw new InvalidCustomerRef({
      reason: "org_id",
      message: "the organisation id is empty or holds a colon or padding",
    });
  }
  return { issuer, orgId };
}

/** The reference for an organisation on a network; throws InvalidCustomerRef. */
export function customerRef(issuer: string, orgId: string): string {
  check(issuer, orgId);
  return `${issuer}:${orgId}`;
}

/** The issuer and organisation id `ref` names; throws InvalidCustomerRef. */
export function parseCustomerRef(ref: string): CustomerRefParts {
  const at = ref.lastIndexOf(":");
  if (at < 0) {
    throw new InvalidCustomerRef({ reason: "issuer", message: "the reference names no issuer" });
  }
  return check(ref.slice(0, at), ref.slice(at + 1));
}
