import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { findChapterImages, listChapters, resolveChapter } from '../tools/bepub/epub-images';

function epubFiles() {
  return unzipSync(
    zipSync({
      'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`),
    'OEBPS/toc.ncx': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="n1">
      <navLabel><text>The Little Red Hen ()</text></navLabel>
      <content src="Text/ch1.xhtml"/>
    </navPoint>
    <navPoint id="n2">
      <navLabel><text>The Oak Tree ()</text></navLabel>
      <content src="Text/ch2.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`),
    'OEBPS/Text/ch1.xhtml': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body>
  <p><img src="../Images/hen.jpg" alt=""/></p>
</body></html>`),
    'OEBPS/Text/ch2.xhtml': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p>No pictures.</p></body></html>`),
    'OEBPS/Images/hen.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    }),
  );
}

describe('epub chapter lookup', () => {
  it('lists spine chapters with their NCX labels', () => {
    expect(listChapters(epubFiles())).toEqual([
      { href: 'OEBPS/Text/ch1.xhtml', title: 'The Little Red Hen ()' },
      { href: 'OEBPS/Text/ch2.xhtml', title: 'The Oak Tree ()' },
    ]);
  });

  it('resolves the human title before the coded href', () => {
    const files = epubFiles();
    expect(resolveChapter(files, 'the little red hen').href).toBe('OEBPS/Text/ch1.xhtml');
    expect(resolveChapter(files, 'The Oak').href).toBe('OEBPS/Text/ch2.xhtml');
    expect(resolveChapter(files, 'ch2.xhtml').href).toBe('OEBPS/Text/ch2.xhtml');
  });

  it('returns the chapter images and rejects an unknown title', () => {
    const files = epubFiles();
    const result = findChapterImages(files, 'The Little Red Hen');
    expect(result.chapter.href).toBe('OEBPS/Text/ch1.xhtml');
    expect(result.images.map((image) => image.file)).toEqual(['hen.jpg']);
    expect(() => findChapterImages(files, 'No Such Story')).toThrow(/Chapters:/);
  });
});
