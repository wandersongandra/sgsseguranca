'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Pt, PtExtensionPayload } from '@/services/ptsService';
import {
  buildPetExtensionPrefill,
  PET_MAX_VALIDADE_TOTAL_HORAS,
} from '@/lib/pt-display';
import { formatLocalDateTimeInput } from './pt-schema-and-data';
import { Button } from '@/components/ui/button';
import { ModalBody, ModalFooter, ModalFrame, ModalHeader } from '@/components/ui/modal-frame';

type PtExtensionModalProps = {
  pt: Pt | null;
  loading: boolean;
  onClose: () => void;
  onConfirm: (payload: PtExtensionPayload) => void;
};

const getLatestReading = (pt: Pt) => {
  const readings = pt.medicoes_atmosfericas ?? [];
  let latest = readings[0];
  let latestMs = -Infinity;
  for (const reading of readings) {
    const ms = reading.registrado_em
      ? new Date(reading.registrado_em).getTime()
      : Number.NaN;
    if (!Number.isNaN(ms) && ms >= latestMs) {
      latestMs = ms;
      latest = reading;
    } else if (latestMs === -Infinity) {
      latest = reading;
    }
  }
  return latest;
};

type ExtensionValidationResult =
  | { ok: true; payload: PtExtensionPayload }
  | { ok: false; error: string };

function validateExtensionForm(input: {
  pt: Pt;
  novaFim: string;
  mesmasAtividades: boolean;
  mesmaEquipe: boolean;
  monitoramentoContinuo: boolean;
  presencaVigia: boolean;
  medidasReavaliadas: boolean;
  intervalos: string;
  continuidade: string;
  hora: string;
  oxigenio: string;
  lel: string;
  co: string;
  h2s: string;
  instrumento: string;
  calibracaoAte: string;
}): ExtensionValidationResult {
  if (!input.novaFim) {
    return { ok: false, error: 'Informe a nova data/hora de término.' };
  }
  const newFimDate = new Date(input.novaFim);
  if (newFimDate <= new Date(input.pt.data_hora_fim)) {
    return {
      ok: false,
      error: 'A nova validade deve ser posterior à validade atual.',
    };
  }
  if (
    newFimDate.getTime() - new Date(input.pt.data_hora_inicio).getTime() >
    PET_MAX_VALIDADE_TOTAL_HORAS * 3_600_000
  ) {
    return {
      ok: false,
      error:
        'A validade total da PET não pode ultrapassar 24 horas a partir do início (NR-33).',
    };
  }
  const allConfirmed =
    input.mesmasAtividades &&
    input.mesmaEquipe &&
    input.monitoramentoContinuo &&
    input.presencaVigia &&
    input.medidasReavaliadas &&
    Boolean(input.intervalos.trim()) &&
    Boolean(input.continuidade.trim());
  if (!allConfirmed) {
    return {
      ok: false,
      error: 'Confirme todas as condições NR-33 (a–g) para prorrogar a PET.',
    };
  }
  const validReading =
    /^([01]\d|2[0-3]):[0-5]\d$/.test(input.hora.trim()) &&
    Boolean(input.instrumento.trim()) &&
    /^\d{4}-\d{2}-\d{2}$/.test(input.calibracaoAte.trim()) &&
    [input.oxigenio, input.lel, input.co, input.h2s].every(
      (v) => v !== '' && !Number.isNaN(Number(v)),
    );
  if (!validReading) {
    return {
      ok: false,
      error:
        'Preencha todos os dados da nova leitura atmosférica dentro dos limites NR-33.',
    };
  }

  return {
    ok: true,
    payload: {
      nova_data_hora_fim: newFimDate.toISOString(),
      mesmas_atividades_e_riscos: true,
      intervalos_parada_retomada: input.intervalos.trim(),
      mesmos_trabalhadores_vigias_supervisores: true,
      continuidade_e_substituicoes: input.continuidade.trim(),
      monitoramento_continuo_atmosfera: true,
      presenca_continua_vigia: true,
      medidas_prevencao_reavaliadas: true,
      nova_leitura: {
        id:
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `ext-reading-${Date.now()}`,
        tipo: 'durante',
        hora: input.hora.trim(),
        oxigenio: Number(input.oxigenio),
        inflamaveis_lel: Number(input.lel),
        co: Number(input.co),
        h2s: Number(input.h2s),
        instrumento: input.instrumento.trim(),
        calibracao_valida_ate: input.calibracaoAte.trim(),
      },
    },
  };
}

export function PtExtensionModal({
  pt,
  loading,
  onClose,
  onConfirm,
}: PtExtensionModalProps) {
  const [novaFim, setNovaFim] = useState('');
  const [intervalos, setIntervalos] = useState('');
  const [continuidade, setContinuidade] = useState('');
  const [mesmasAtividades, setMesmasAtividades] = useState(false);
  const [mesmaEquipe, setMesmaEquipe] = useState(false);
  const [monitoramentoContinuo, setMonitoramentoContinuo] = useState(false);
  const [presencaVigia, setPresencaVigia] = useState(false);
  const [medidasReavaliadas, setMedidasReavaliadas] = useState(false);
  const [hora, setHora] = useState('');
  const [oxigenio, setOxigenio] = useState('20.9');
  const [lel, setLel] = useState('0');
  const [co, setCo] = useState('0');
  const [h2s, setH2s] = useState('0');
  const [instrumento, setInstrumento] = useState('');
  const [calibracaoAte, setCalibracaoAte] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!pt) return;
    const baseEnd = new Date(pt.data_hora_fim);
    const maxEnd = new Date(
      new Date(pt.data_hora_inicio).getTime() +
        PET_MAX_VALIDADE_TOTAL_HORAS * 3_600_000,
    );
    const suggested = new Date(Math.min(baseEnd.getTime() + 4 * 3_600_000, maxEnd.getTime()));
    const prefill = buildPetExtensionPrefill(pt.acessos ?? [], pt.executantes ?? []);
    setNovaFim(formatLocalDateTimeInput(suggested));
    setIntervalos(prefill.intervalos_parada_retomada);
    setContinuidade(prefill.continuidade_e_substituicoes);
    setMesmasAtividades(false);
    setMesmaEquipe(false);
    setMonitoramentoContinuo(false);
    setPresencaVigia(false);
    setMedidasReavaliadas(false);
    const now = new Date();
    setHora(
      `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
    );
    setOxigenio('20.9');
    setLel('0');
    setCo('0');
    setH2s('0');
    const latestReading = getLatestReading(pt);
    setInstrumento(latestReading?.instrumento || '');
    setCalibracaoAte(latestReading?.calibracao_valida_ate || '');
    setValidationError(null);
  }, [pt]);

  const maxDateTime = useMemo(() => {
    if (!pt?.data_hora_inicio) return undefined;
    const max = new Date(
      new Date(pt.data_hora_inicio).getTime() +
        PET_MAX_VALIDADE_TOTAL_HORAS * 3_600_000,
    );
    return formatLocalDateTimeInput(max);
  }, [pt?.data_hora_inicio]);

  if (!pt) return null;

  const handleConfirm = () => {
    const result = validateExtensionForm({
      pt,
      novaFim,
      mesmasAtividades,
      mesmaEquipe,
      monitoramentoContinuo,
      presencaVigia,
      medidasReavaliadas,
      intervalos,
      continuidade,
      hora,
      oxigenio,
      lel,
      co,
      h2s,
      instrumento,
      calibracaoAte,
    });
    if (!result.ok) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    onConfirm(result.payload);
  };

  return (
    <ModalFrame
      isOpen
      onClose={onClose}
      initialFocusRef={firstInputRef}
      shellClassName="max-w-2xl"
    >
      <ModalHeader
        title={`Prorrogar PET ${pt.numero}`}
        description="Prorrogação NR-33 (item 33.5.12.1): exclusiva para supervisor de entrada, respeitando 24h totais e nova leitura atmosférica."
        onClose={onClose}
      />
      <ModalBody>
        <div className="space-y-4">
          <div>
            <label
              htmlFor="pet-extension-end"
              className="mb-1 block text-sm font-semibold text-[var(--ds-color-text-primary)]"
            >
              Nova data/hora de término (máx. 24h do início){' '}
              <span className="text-[var(--ds-color-danger)]">*</span>
            </label>
            <input
              ref={firstInputRef}
              id="pet-extension-end"
              type="datetime-local"
              value={novaFim}
              max={maxDateTime}
              onChange={(event) => setNovaFim(event.target.value)}
              className="block w-full rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-[var(--ds-color-border-default)] p-3 text-xs">
            <p className="font-semibold text-[var(--ds-color-text-primary)]">
              Condições obrigatórias NR-33 33.5.12.1 (a–g)
            </p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={mesmasAtividades}
                onChange={(e) => setMesmasAtividades(e.target.checked)}
              />
              <span>a) Mesmas atividades e mesmos riscos da PET original</span>
            </label>
            <label className="block">
              <span className="font-medium">
                b) Intervalos de parada e retomada de todas as equipes *
              </span>
              <textarea
                rows={2}
                value={intervalos}
                onChange={(e) => setIntervalos(e.target.value)}
                placeholder="Ex: Pausa 12h00-13h00 com saída total e retomada após nova medição."
                className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={mesmaEquipe}
                onChange={(e) => setMesmaEquipe(e.target.checked)}
              />
              <span>
                c) Os mesmos trabalhadores autorizados, vigias e supervisores permanecem na PET
              </span>
            </label>
            <label className="block">
              <span className="font-medium">
                d) Continuidade da atividade e registro de substituições a cada entrada e saída *
              </span>
              <textarea
                rows={2}
                value={continuidade}
                onChange={(e) => setContinuidade(e.target.value)}
                placeholder="Ex: Atividade contínua mantendo a equipe nominal relacionada nesta PET."
                className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={monitoramentoContinuo}
                onChange={(e) => setMonitoramentoContinuo(e.target.checked)}
              />
              <span>e) Monitoramento contínuo da atmosfera mantido</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={presencaVigia}
                onChange={(e) => setPresencaVigia(e.target.checked)}
              />
              <span>f) Presença contínua do vigia junto à entrada confirmada</span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={medidasReavaliadas}
                onChange={(e) => setMedidasReavaliadas(e.target.checked)}
              />
              <span>g) Medidas de prevenção e resgate reavaliadas</span>
            </label>
          </div>

          <div className="space-y-2 rounded-lg border border-[var(--ds-color-border-default)] p-3">
            <p className="text-xs font-semibold text-[var(--ds-color-text-primary)]">
              Nova leitura atmosférica no momento da prorrogação *
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="text-[11px]">
                Hora (HH:mm)
                <input
                  type="text"
                  value={hora}
                  onChange={(e) => setHora(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[11px]">
                O₂ (%)
                <input
                  type="number"
                  step="0.1"
                  value={oxigenio}
                  onChange={(e) => setOxigenio(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[11px]">
                LIE (%)
                <input
                  type="number"
                  step="0.1"
                  value={lel}
                  onChange={(e) => setLel(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[11px]">
                CO (ppm)
                <input
                  type="number"
                  step="1"
                  value={co}
                  onChange={(e) => setCo(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[11px]">
                H₂S (ppm)
                <input
                  type="number"
                  step="0.5"
                  value={h2s}
                  onChange={(e) => setH2s(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="col-span-2 text-[11px]">
                Instrumento
                <input
                  type="text"
                  value={instrumento}
                  onChange={(e) => setInstrumento(e.target.value)}
                  placeholder="Ex: Detector multigas MX6"
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
              <label className="text-[11px]">
                Calibração até
                <input
                  type="date"
                  value={calibracaoAte}
                  onChange={(e) => setCalibracaoAte(e.target.value)}
                  className="mt-1 block w-full rounded border border-[var(--ds-color-border-default)] px-2 py-1 text-xs"
                />
              </label>
            </div>
          </div>

          {validationError ? (
            <p role="alert" className="text-sm text-[var(--ds-color-danger)]">
              {validationError}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
          Cancelar
        </Button>
        <Button type="button" variant="primary" onClick={handleConfirm} loading={loading}>
          Confirmar prorrogação
        </Button>
      </ModalFooter>
    </ModalFrame>
  );
}

export default PtExtensionModal;
