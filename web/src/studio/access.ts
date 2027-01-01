/**
 * Whether this account may use Studio, and what it is offered. The server
 * decides: a 404 from /api/media/studio means the public page.
 */
import { ApiError, request } from "../api/client";
import type { CreationKind } from "./creation";

export interface StudioModel {
	id: string;
	label: string;
	credits: number;
	kind: CreationKind;
	/** Aspect ratios the model offers, the default first. */
	aspects?: string[];
	/** Voices the model reads with, the default first. */
	voices?: { id: string; label: string }[];
	/** The model's own prompt limit, where it has one. */
	maxChars?: number;
}

export interface StudioState {
	models: StudioModel[];
	balance: number;
}

export async function loadStudio(): Promise<StudioState | null> {
	try {
		return (await (await request("/api/media/studio", { auth: true })).json()) as StudioState;
	} catch (error) {
		if (error instanceof ApiError && (error.status === 404 || error.kind === "unauthorized")) return null;
		throw error;
	}
}
