import type { Browser } from '@playwright/test';

export const channel: string | undefined;
export function flags(film?: string): string[];
export function open(film?: string): Promise<Browser>;
