/**
 * One way to parse a chapter document.
 *
 * EPUB chapter files are XHTML: `<title/>`, `<link/>`, and `<meta/>` are
 * self-closing. Parsed as `text/html`, a self-closing `<title/>` never closes
 * and swallows the rest of the document, so the body looks empty — which is
 * how `test_data/Anton Taucht Ab.epub` produced chapters with zero text.
 *
 * `application/xhtml+xml` is the correct type. A document that is not
 * well-formed falls back to the HTML parser, which recovers a tree; that is
 * the only case where recovery is preferable to a real parse.
 */
import { JSDOM } from 'jsdom';

export function parseXhtml(html: string): Document {
  try {
    const document = new JSDOM(html, { contentType: 'application/xhtml+xml' }).window.document;
    if (document.body) return document;
  } catch {
    /* not well-formed XHTML; fall through to the recovering parser */
  }
  return new JSDOM(html, { contentType: 'text/html' }).window.document;
}
