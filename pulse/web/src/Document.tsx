import type { JSX } from "@solidjs/web";

/**
 * The page shell start mode serves for every path. In client mode the server
 * renders it with no children, and the client entry renders the app into its
 * `<body>`.
 */
export default function Document(props: { children?: JSX.Element }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Pulse</title>
      </head>
      <body>{props.children}</body>
    </html>
  );
}
