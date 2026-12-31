import type { HelpAbout } from "./about";

export type SendOutcome =
  | { readonly ok: true; readonly reference: string }
  | {
      readonly ok: false;
      readonly reason: "too_many" | "bad_address" | "signed_out" | "off" | "failed";
    };

export interface HelpFormProps {
  about: HelpAbout;
  onRemoveAbout: () => void;
  address: "optional" | "required";
  supportEmail: string;
  onSend: (message: {
    text: string;
    replyTo: string | undefined;
    withAbout: boolean;
  }) => Promise<SendOutcome>;
}

export default function HelpForm(_props: HelpFormProps) {
  return <form />;
}
