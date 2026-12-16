import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

// Web page around the app (web only).
// On iPhone, Safari's bottom bar covers the bottom of a "100%" high page: the app
// takes the visible height instead (100dvh), so the tab bar labels stay visible.
// headNodes / bodyNodes carry the app's scripts, styles and favicon: without them
// the browser gets an empty page (server output renders the document by streaming).
export default function Root({ children }: PropsWithChildren) {
  const { htmlAttributes, bodyAttributes, headNodes, bodyNodes } = useServerDocumentContext();
  return (
    <html lang="fr" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: css }} />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}

const css = `
html, body, #root { height: 100%; }
@supports (height: 100dvh) {
  html, body, #root { height: 100dvh; }
}
body { overflow: hidden; background-color: #F3F7FB; }
`;
