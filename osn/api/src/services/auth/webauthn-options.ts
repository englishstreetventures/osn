import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialDescriptorJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";

export type CredentialDescriptor = Omit<PublicKeyCredentialDescriptorJSON, "type"> & {
  type: "public-key";
};

export type RequestOptions = Omit<PublicKeyCredentialRequestOptionsJSON, "allowCredentials"> & {
  allowCredentials?: CredentialDescriptor[];
};

export type CreationOptions = Omit<PublicKeyCredentialCreationOptionsJSON, "excludeCredentials"> & {
  excludeCredentials?: CredentialDescriptor[];
};

const toDescriptors = (list: PublicKeyCredentialDescriptorJSON[]): CredentialDescriptor[] =>
  list.map((c) => ({ ...c, type: "public-key" }));

export const requestOptions = ({
  allowCredentials,
  ...rest
}: PublicKeyCredentialRequestOptionsJSON): RequestOptions =>
  allowCredentials ? { ...rest, allowCredentials: toDescriptors(allowCredentials) } : rest;

export const creationOptions = ({
  excludeCredentials,
  ...rest
}: PublicKeyCredentialCreationOptionsJSON): CreationOptions =>
  excludeCredentials ? { ...rest, excludeCredentials: toDescriptors(excludeCredentials) } : rest;

/**
 * The transports a passkey row stored at registration, as the library takes
 * them: the strings of a stored list, and nothing for any other shape (text
 * that is not JSON, a string, an object), so one row can never break the
 * options a ceremony is answered with.
 */
export const storedTransports = (json: string | null): string[] | undefined => {
  if (!json) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  return Array.isArray(parsed)
    ? parsed.filter((t): t is string => typeof t === "string")
    : undefined;
};
