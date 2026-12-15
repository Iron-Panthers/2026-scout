import { supabase } from "./supabase";
import {
  boxFromCell,
  boxesFromNumbers,
  findCells,
  normalizeGray,
  PIT_MAP_DETECT_VERSION,
  uprightCell,
  type PitMapBox,
  type PitMapLayout,
  type ReadNumber,
} from "./pitMapBoxes";

export { PIT_MAP_DETECT_VERSION } from "./pitMapBoxes";
export type { PitMapBox, PitMapLayout } from "./pitMapBoxes";

/** Maps are read at least this wide, so small team numbers are big enough to read. */
const READ_WIDTH = 2000;

/** What's read off a map: digits, and capital letters so pit locations ("A26") aren't taken for numbers. */
const TEXT_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Read back off a canvas, so it has to come with CORS (public storage does)
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Couldn't load the map image."));
    image.src = url;
  });
}

/**
 * Finds each team's pit on a map image (in the browser, with Tesseract, loaded only when needed):
 * first each closed box on the map (upright or at an angle) is read on its own, then the whole
 * map is read for any team still not found (on maps whose pits aren't closed boxes), keeping only
 * teams at the event and ignoring anything starting with a letter (pit locations). Light-on-dark
 * maps are read flipped.
 */
export async function detectPitMapLayout(imageUrl: string, teams: number[]): Promise<PitMapLayout> {
  const image = await loadImage(imageUrl);
  const scale = Math.max(1, READ_WIDTH / image.naturalWidth);
  const width = Math.round(image.naturalWidth * scale);
  const height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Couldn't read the map image.");
  // Transparent parts of the map read as white, not black
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const raw = new Uint8Array(width * height);
  for (let i = 0; i < raw.length; i++) raw[i] = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000;
  // Dark lines and numbers on light, whichever way round the map is drawn; it's read from this
  const gray = normalizeGray(raw);
  const pixels = context.createImageData(width, height);
  for (let i = 0; i < gray.length; i++) {
    pixels.data[i * 4] = pixels.data[i * 4 + 1] = pixels.data[i * 4 + 2] = gray[i];
    pixels.data[i * 4 + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);

  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng");
  try {
    const boxes: Record<string, PitMapBox> = {};

    // Each box, read on its own: turned upright, just inside its lines, at twice the size
    // As a block, letters too: a box can hold its pit's location ("A26") over the team number,
    // which is told apart by starting with a letter
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: TEXT_CHARACTERS });
    const piece = document.createElement("canvas");
    const pieceContext = piece.getContext("2d");
    if (!pieceContext) throw new Error("Couldn't read the map image.");
    const inset = 3;
    const zoom = 2;
    for (const cell of findCells(gray, width, height)) {
      const upright = uprightCell(cell);
      piece.width = Math.round((upright.width - inset * 2) * zoom);
      piece.height = Math.round((upright.height - inset * 2) * zoom);
      if (piece.width < 8 || piece.height < 8) continue;
      pieceContext.setTransform(1, 0, 0, 1, 0, 0);
      pieceContext.fillStyle = "#fff";
      pieceContext.fillRect(0, 0, piece.width, piece.height);
      pieceContext.translate(piece.width / 2, piece.height / 2);
      pieceContext.scale(zoom, zoom);
      pieceContext.rotate((-upright.angle * Math.PI) / 180);
      pieceContext.drawImage(canvas, -upright.cx, -upright.cy);
      const { data: read } = await worker.recognize(piece, {}, { text: true, blocks: true });
      const words = (read.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words)));
      const found = boxFromCell(cell, words, { width: upright.width, height: upright.height, inset, zoom }, width, height, teams);
      if (found && !boxes[found[0]]) boxes[found[0]] = found[1];
    }

    // Then the whole map, for any team not in a closed box
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: TEXT_CHARACTERS });
    const { data: page } = await worker.recognize(canvas, {}, { blocks: true });
    const numbers: ReadNumber[] = (page.blocks ?? []).flatMap((block) =>
      block.paragraphs.flatMap((paragraph) =>
        paragraph.lines.flatMap((line) =>
          line.words.map((word) => ({
            text: word.text,
            confidence: word.confidence,
            bbox: word.bbox,
            symbols: word.symbols.map((symbol) => ({ text: symbol.text, bbox: symbol.bbox })),
          }))
        )
      )
    );
    for (const [team, box] of Object.entries(boxesFromNumbers(numbers, gray, width, height, teams))) boxes[team] ??= box;

    return { imageUrl, version: PIT_MAP_DETECT_VERSION, boxes };
  } finally {
    await worker.terminate();
  }
}

/**
 * Saves a layout found for an event's current map (only taken while it has none for that map, or
 * one found an older way, or one with fewer teams).
 */
export async function savePitMapLayout(eventId: string, layout: PitMapLayout): Promise<boolean> {
  const { data, error } = await supabase.rpc("save_pit_map_layout", { p_event_id: eventId, p_layout: layout });
  if (error) {
    console.error("Error saving pit map layout:", error);
    return false;
  }
  return !!data;
}
