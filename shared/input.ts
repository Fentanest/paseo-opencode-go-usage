import { z } from "zod";

/** Locates one OpenCode credential by its ID. Never carries the key itself. */
export const inputSchema = z.object({ credentialId: z.string().min(1) }).strict();
export type Input = z.infer<typeof inputSchema>;
