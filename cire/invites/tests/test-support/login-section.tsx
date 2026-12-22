import type { FrameId } from "@cire/invite-frames";
import type { ComponentProps } from "solid-js";

import {
  type LoginPanelClasses,
  LoginSection as FramedLoginSection,
} from "../../src/components/LoginSection";
import { LOGIN_PANEL as atelier } from "../../src/frames/atelier/login-panel";
import { LOGIN_PANEL as classic } from "../../src/frames/classic/login-panel";
import { LOGIN_PANEL as gala } from "../../src/frames/gala/login-panel";

export const LOGIN_PANELS: Record<FrameId, LoginPanelClasses> = { classic, gala, atelier };

type Props = ComponentProps<typeof FramedLoginSection>;

export function LoginSection(props: Omit<Props, "layout"> & Partial<Pick<Props, "layout">>) {
  return <FramedLoginSection {...props} layout={props.layout ?? classic} />;
}
