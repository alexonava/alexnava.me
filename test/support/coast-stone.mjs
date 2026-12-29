import { readFile } from "node:fs/promises";
import { coastRockGeometry, unpackCoastRock } from "../../src/scene/coast-rock.js";

/** The delivered coast (stacks, cliff and shelf), as the page unpacks it. */
export async function coastStone(tier) {
  const bytes = await readFile(
    new URL(`../../images/materials/coast-rock-${tier}.bin`, import.meta.url),
  );
  return coastRockGeometry(
    await unpackCoastRock(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ),
  );
}
