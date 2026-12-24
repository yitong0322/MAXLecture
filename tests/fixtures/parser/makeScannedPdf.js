// Makes a "scanned" PDF out of a PDF, for tests: each listed page is drawn to a picture (optionally turned and skewed),
// JPEG-compressed and put on a page of its own, with no words to select. Usage (macOS):
//   osascript -l JavaScript makeScannedPdf.js in.pdf out.pdf "spec,spec,..." [jpeg quality 0..1, default 0.6]
// scanned-lecture.pdf: scanned-lecture.html printed to PDF by Chrome (A4, no headers), then
//   osascript -l JavaScript makeScannedPdf.js printed.pdf scanned-lecture.pdf "1:skew=0.7,2:turn=90:rotate=270" 0.35
// spec per output page: "<srcPage>[:skew=<deg>][:turn=<deg>][:rotate=<deg>]"
//   skew: small turn of the picture (deg, ccw); turn: the picture turned by 90/180/270 (clockwise) as if put in the
//   scanner sideways; rotate: the page's /Rotate.
// It makes no pages with words of their own: PDFKit drops the fonts of a page printed by Chrome when it writes it
// again. A file with both is printed by Chrome itself, with the pictures as full-page images.
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('Quartz');
function run(argv) {
  const [input, output, specs, quality] = argv;
  const src = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(input));
  const out = $.PDFDocument.alloc.init;
  const DPI = 150;
  specs.split(',').forEach((spec, i) => {
    const parts = spec.split(':');
    const n = Number(parts[0]);
    const opt = {};
    parts.slice(1).forEach((p) => { const [k, v] = p.split('='); opt[k] = v === undefined ? true : Number(v); });
    const page = src.pageAtIndex(n - 1);
    const b = page.boundsForBox(0);
    const W = b.size.width, H = b.size.height;
    const scale = DPI / 72;
    const pw = Math.round(W * scale), ph = Math.round(H * scale);
    const thumb = page.thumbnailOfSizeForBox($.NSMakeSize(pw, ph), 0);
    const turn = opt.turn || 0;
    const sideways = turn % 180 !== 0;
    const iw = sideways ? ph : pw, ih = sideways ? pw : ph;
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, iw, ih, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext(ctx);
    // paper that is not quite white
    $.NSColor.colorWithCalibratedRedGreenBlueAlpha(0.96, 0.955, 0.94, 1).set;
    $.NSBezierPath.fillRect($.NSMakeRect(0, 0, iw, ih));
    const t = $.NSAffineTransform.transform;
    t.translateXByYBy(iw / 2, ih / 2);
    t.rotateByDegrees(-turn + (opt.skew || 0));
    t.translateXByYBy(-pw / 2, -ph / 2);
    t.concat;
    thumb.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, pw, ph), $.NSZeroRect, 14, 1);
    $.NSGraphicsContext.restoreGraphicsState;
    const jpeg = rep.representationUsingTypeProperties(3, $({ NSImageCompressionFactor: Number(quality) || 0.6 }));
    const img = $.NSImage.alloc.initWithData(jpeg);
    img.setSize($.NSMakeSize(sideways ? H : W, sideways ? W : H));
    const p = $.PDFPage.alloc.initWithImage(img);
    if (opt.rotate) p.setRotation(opt.rotate);
    out.insertPageAtIndex(p, out.pageCount);
  });
  out.writeToFile(output);
  return `${out.pageCount} pages`;
}
