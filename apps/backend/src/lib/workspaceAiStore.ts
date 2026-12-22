/**
 * Persistência (Prisma) das chaves de IA por workspace + instância padrão do
 * serviço. Toda consulta filtra por `workspaceId`.
 */
import type { AIChatMessage, WorkspaceAiProvider } from '@repo/types';
import { prisma } from '@/lib/prisma';
import {
  createWorkspaceAiService,
  type WorkspaceAiChatOptions,
  type WorkspaceAiChatResult,
  type WorkspaceAiStore,
} from '@/lib/workspaceAi';

export const prismaWorkspaceAiStore: WorkspaceAiStore = {
  list(workspaceId) {
    return prisma.workspaceAiKey.findMany({ where: { workspaceId } });
  },

  get(workspaceId, provider) {
    return prisma.workspaceAiKey.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
  },

  save(workspaceId, provider, data) {
    return prisma.workspaceAiKey.upsert({
      where: { workspaceId_provider: { workspaceId, provider } },
      create: {
        workspaceId,
        provider,
        encryptedKey: data.encryptedKey,
        model: data.model,
        active: true,
        createdBy: data.actor,
        updatedBy: data.actor,
      },
      // Chave nova = resultado do teste anterior não vale mais.
      update: {
        encryptedKey: data.encryptedKey,
        model: data.model,
        active: true,
        lastTestedAt: null,
        lastTestOk: null,
        updatedBy: data.actor,
      },
    });
  },

  async update(workspaceId, provider, patch) {
    const { count } = await prisma.workspaceAiKey.updateMany({
      where: { workspaceId, provider },
      data: patch,
    });
    if (count === 0) return null;
    return prisma.workspaceAiKey.findUnique({
      where: { workspaceId_provider: { workspaceId, provider } },
    });
  },

  async setDefault(workspaceId, provider) {
    await prisma.$transaction([
      prisma.workspaceAiKey.updateMany({
        where: { workspaceId, provider: { not: provider } },
        data: { isDefault: false },
      }),
      prisma.workspaceAiKey.updateMany({
        where: { workspaceId, provider },
        data: { isDefault: true },
      }),
    ]);
  },

  async remove(workspaceId, provider) {
    const { count } = await prisma.workspaceAiKey.deleteMany({ where: { workspaceId, provider } });
    return count > 0;
  },
};

export const workspaceAi = createWorkspaceAiService(prismaWorkspaceAiStore);

/**
 * Ponto de entrada pra funcionalidades futuras que usem a IA do cliente.
 * Ver `createWorkspaceAiService().chat`.
 */
export function workspaceAiChat(
  workspaceId: number,
  provider: WorkspaceAiProvider | 'default',
  messages: AIChatMessage[],
  opts?: WorkspaceAiChatOptions,
): Promise<WorkspaceAiChatResult> {
  return workspaceAi.chat(workspaceId, provider, messages, opts);
}
