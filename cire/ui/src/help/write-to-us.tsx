import { proseLinkClass } from "../button";

/** The way round Help: the support address, which each failure ends on. */
export default function WriteToUs(props: { supportEmail: string }) {
  return (
    <>
      You can also write to{" "}
      <a href={`mailto:${props.supportEmail}`} class={`${proseLinkClass()} base:wrap-anywhere`}>
        {props.supportEmail}
      </a>
      .
    </>
  );
}
