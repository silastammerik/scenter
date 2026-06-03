/**
 * Wrapper fino em volta do `TerminalModal` que faz polling na task de
 * fix aplicado pelo hardening audit. Segue o pattern "running → ok/fail"
 * e adiciona um footer ao log quando completa (porque o checklist só
 * re-roda no próximo heartbeat do agent ≤60s, e sem o hint o user pode
 * achar que o fix falhou).
 */

import { useCallback, useEffect, useState } from 'react';
import type { AgentTaskDTO } from '@repo/types';
import { api } from '@/lib/api';
import { TerminalModal } from '@/components/TerminalModal';

export function SecurityFixTerminalModal({
  serverId,
  taskId,
  title,
  onClose,
}: {
  serverId: string;
  taskId: number;
  title: string;
  onClose: () => void;
}) {
  const [task, setTask] = useState<AgentTaskDTO | null>(null);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const t = await api.getTask(serverId, taskId);
        if (!mounted) return;
        setTask(t);
        if (t.status === 'done' || t.status === 'failed' || t.status === 'expired') {
          return;
        }
      } catch {
        // silencioso — tenta de novo
      }
      if (mounted) setTimeout(poll, 1200);
    };
    void poll();
    return () => {
      mounted = false;
    };
  }, [serverId, taskId]);

  const handleCancel = useCallback(async () => {
    if (cancelling) return;
    if (
      !window.confirm(
        'Marcar esta task como expirada?\n\nIsso só destrava o sCenter — o processo no servidor (se ainda estiver rodando) continua. Use a aba Terminal pra verificar/matar manualmente.',
      )
    ) {
      return;
    }
    setCancelling(true);
    try {
      const updated = await api.cancelTask(serverId, taskId);
      setTask(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setCancelling(false);
    }
  }, [serverId, taskId, cancelling]);

  const baseLog = task?.outputLog ?? '';
  const running = !task || task.status === 'pending' || task.status === 'claimed';
  const ok = task?.status === 'done' && task.ok !== false;
  // Adiciona um footer claro pro usuário quando completa — o checklist
  // só re-roda no próximo heartbeat do agent (≤60s), então sem isso
  // ele vê "VULNERÁVEL" e acha que o fix falhou.
  const log = !running && ok
    ? `${baseLog}\n\n──────────────────────────────────────\n✓ Fix aplicado com sucesso.\nO checklist é re-avaliado no próximo heartbeat do agent (≤60s). Feche este terminal e clique em "recarregar" no checklist.`
    : !running && !ok
      ? `${baseLog}\n\n──────────────────────────────────────\n✗ Fix falhou. Veja o log acima pra diagnosticar.`
      : baseLog;
  return (
    <TerminalModal
      title={title}
      log={log}
      tone={running ? 'running' : ok ? 'ok' : 'fail'}
      onClose={onClose}
      running={running}
      onCancel={handleCancel}
      cancelling={cancelling}
    />
  );
}
