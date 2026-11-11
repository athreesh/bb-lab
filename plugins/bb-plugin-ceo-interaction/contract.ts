import { defineRpcContract } from '@get-bb/plugin-sdk';
import { z } from 'zod';
export const assignmentSchema = z.object({
  threadId: z.string().min(1).max(200),
  name: z.string().trim().max(120), role: z.string().trim().max(200),
  expectation: z.string().trim().max(4000),
  priority: z.enum(['high', 'normal', 'low']),
  reviewDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')),
  notes: z.string().trim().max(8000),
});
export type Assignment = z.infer<typeof assignmentSchema>;
export const goalSchema = z.object({
  objective: z.string(), status: z.string(), tokensUsed: z.number(),
  tokenBudget: z.number().nullable(), timeUsedSeconds: z.number(),
});
const agentSchema = z.object({
  id: z.string(), title: z.string(), projectId: z.string(), project: z.string(),
  provider: z.string(), status: z.string(), attention: z.boolean(),
  pendingInteraction: z.boolean(), updatedAt: z.number(), parentId: z.string().nullable(),
  hidden: z.boolean(), activeGoals: z.number(), goal: goalSchema.nullable(), goalError: z.boolean(), summary: z.string().nullable(), backgroundAgents: z.number(),
  assignment: assignmentSchema.nullable(),
});
export type Agent = z.infer<typeof agentSchema>;
export const rpcContract = defineRpcContract({
  overview: { input: z.null(), output: z.object({ agents: z.array(agentSchema), fetchedAt: z.number(), truncated: z.boolean() }) },
  details: { input: z.object({ threadId: z.string().min(1) }), output: z.object({
    goal: goalSchema.nullable(), output: z.string().nullable(),
    todos: z.array(z.object({ text: z.string(), status: z.string() })),
  }) },
  saveAssignment: { input: assignmentSchema, output: assignmentSchema },
  removeAssignment: { input: z.object({ threadId: z.string().min(1) }), output: z.null() },
});
export type Contract = typeof rpcContract;
