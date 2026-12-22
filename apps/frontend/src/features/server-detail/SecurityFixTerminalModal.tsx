/**
 * Wrapper fino em volta do `TerminalModal` que faz polling na task de
 * fix aplicado pelo hardening audit. Segue o pattern "running → ok/fail"
 * e adiciona um footer ao log quando completa (porque o checklist só
 * re-roda no próximo heartbeat do agent ≤60s, e sem o hint o user pode
 * achar que o fix falhou).
 */

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('ops', { keyPrefix: 'fix_terminal' });
  const [task, setTask] = useState<AgentTaskDTO | null>(null);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const fetched = await api.getTask(serverId, taskId);
        if (!mounted) return;
        setTask(fetched);
        if (fetched.status === 'done' || fetched.status === 'failed' || fetched.status === 'expired') {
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
    if (!window.confirm(t('confirm_expire'))) {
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
  }, [serverId, taskId, cancelling, t]);

  const baseLog = task?.outputLog ?? '';
  const running = !task || task.status === 'pending' || task.status === 'claimed';
  const ok = task?.status === 'done' && task.ok !== false;
  // Adiciona um footer claro pro usuário quando completa — o checklist
  // só re-roda no próximo heartbeat do agent (≤60s), então sem isso
  // ele vê "VULNERÁVEL" e acha que o fix falhou.
  const log = !running && ok
    ? `${baseLog}\n\n──────────────────────────────────────\n${t('success_footer')}`
    : !running && !ok
      ? `${baseLog}\n\n──────────────────────────────────────\n${t('fail_footer')}`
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
