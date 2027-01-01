/**
 * Five stills made for Studio, shown as examples: in the filmstrip of someone
 * with no creations yet, and on the stage of the Image and Audio tabs.
 */
import type { StudioKey } from "../i18n/studio";
import bottle from "./examples/bottle.webp?url";
import falcon from "./examples/falcon.webp?url";
import horse from "./examples/horse.webp?url";
import jellyfish from "./examples/jellyfish.webp?url";
import village from "./examples/village.webp?url";

export const EXAMPLES: readonly { id: string; image: string; label: StudioKey; text: StudioKey }[] = [
	{ id: "horse", image: horse, label: "exampleHorse", text: "exampleHorseText" },
	{ id: "falcon", image: falcon, label: "exampleFalcon", text: "exampleFalconText" },
	{ id: "jellyfish", image: jellyfish, label: "exampleJellyfish", text: "exampleJellyfishText" },
	{ id: "bottle", image: bottle, label: "exampleBottle", text: "exampleBottleText" },
	{ id: "village", image: village, label: "exampleVillage", text: "exampleVillageText" },
];
