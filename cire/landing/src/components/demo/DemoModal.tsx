import Button from "@cire/ui/button";
import { Modal } from "@shared/ui/ui/modal";
import type { JSX } from "@solidjs/web";

interface DemoModalProps {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  children: JSX.Element;
}

export function DemoModal(props: DemoModalProps) {
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      labelledBy={props.labelledBy}
      presentation="sheet"
      class="relative max-w-120 overscroll-contain"
    >
      <Button
        variant="bare"
        size="icon"
        aria-label="Close"
        onClick={props.onClose}
        class="absolute top-2 right-2 z-10 h-11 w-11"
      >
        &times;
      </Button>
      {props.children}
    </Modal>
  );
}
