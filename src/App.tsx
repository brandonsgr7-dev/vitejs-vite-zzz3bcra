import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import QrScanner from './components/QrScanner';
import {
  HMAC_URL,
  CLIENT_FORM_URL,
  SOLICITUD_TTL_MS,
  DEFAULT_SEDE,
  API_PATHS,
  LS_KEYS,
} from './config';

// ─────────────────────────────────────────
// MODO DEV: validar sin backend con tokens "EVT:<eventId>"
const DEV_MODE = true;
// ─────────────────────────────────────────

type Rol = 'cajera' | 'supervisor' | 'gerencia' | 'admin';
type TipoEvento = 'BONO' | 'BINGO';
type EstadoEvento = 'ABIERTO' | 'CERRADO';

type Usuario = { id: string; nombre: string; rol: Rol };
type Evento = {
  id: string;
  tipo: TipoEvento;
  concepto: string;
  estado: EstadoEvento;
  sede: string;
  montoBono?: number | null;
  cupoBingo?: number | null;
  fondo?: string;
  titulo?: string;
  creadoPor: string;
  abiertoEn?: number;
};

const seedUsuarios: Usuario[] = [
  { id: 'U001', nombre: 'Astrid', rol: 'cajera' },
  { id: 'U002', nombre: 'Valeria', rol: 'cajera' },
  { id: 'SUP01', nombre: 'Supervisor', rol: 'supervisor' },
];

// util
function generarId(tipo: TipoEvento): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suf = '';
  for (let i = 0; i < 5; i++)
    suf += abc[Math.floor(Math.random() * abc.length)];
  return `${tipo}-${suf}`;
}

export default function App() {
  // ===== Estado restaurado de localStorage =====
  const [sede, setSede] = useState(
    () => localStorage.getItem(LS_KEYS.sede) || DEFAULT_SEDE
  );
  const [usuario, setUsuario] = useState<Usuario>(() => {
    const id = localStorage.getItem(LS_KEYS.usuarioId);
    return seedUsuarios.find((u) => u.id === id) || seedUsuarios[2];
  });
  const [eventos, setEventos] = useState<Record<string, Evento>>(() => {
    try {
      const raw = localStorage.getItem(LS_KEYS.eventos);
      return raw ? (JSON.parse(raw) as Record<string, Evento>) : {};
    } catch {
      return {};
    }
  });
  const [eventoActualId, setEventoActualId] = useState<string | null>(() =>
    localStorage.getItem(LS_KEYS.eventoActualId)
  );

  // UI / Scanner
  const [usarCamara, setUsarCamara] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [manualToken, setManualToken] = useState('');

  // Debug
  const [lastToken, setLastToken] = useState('');
  const [lastPayload, setLastPayload] = useState<any>(null);

  // Campos (ejemplo abrir bono)
  const [montoBono, setMontoBono] = useState<number>(10000);
  const [imgFondo, setImgFondo] = useState<string>('');

  // ===== Persistencia =====
  useEffect(() => localStorage.setItem(LS_KEYS.sede, sede), [sede]);
  useEffect(
    () => localStorage.setItem(LS_KEYS.usuarioId, usuario.id),
    [usuario]
  );
  useEffect(
    () => localStorage.setItem(LS_KEYS.eventos, JSON.stringify(eventos)),
    [eventos]
  );
  useEffect(() => {
    if (eventoActualId)
      localStorage.setItem(LS_KEYS.eventoActualId, eventoActualId);
    else localStorage.removeItem(LS_KEYS.eventoActualId);
  }, [eventoActualId]);

  // ===== Derivados =====
  const eventoActual = useMemo(
    () => (eventoActualId ? eventos[eventoActualId] ?? null : null),
    [eventos, eventoActualId]
  );

  // Link para clientes -> FORM público (no es el token final)
  const eventoLinkCliente = useMemo(() => {
    if (!eventoActual) return '';
    const exp = Date.now() + SOLICITUD_TTL_MS;
    const url = new URL(CLIENT_FORM_URL);
    url.searchParams.set('eventId', eventoActual.id);
    url.searchParams.set('sede', sede);
    url.searchParams.set('exp', String(exp));
    if (imgFondo) url.searchParams.set('bg', imgFondo);
    return url.toString();
  }, [eventoActual, sede, imgFondo]);

  // ===== Acciones =====
  function abrirEventoBono() {
    const id = generarId('BONO');
    const ev: Evento = {
      id,
      tipo: 'BONO',
      concepto: 'Bono variable',
      estado: 'ABIERTO',
      sede,
      montoBono,
      fondo: imgFondo || undefined,
      creadoPor: usuario.id,
      abiertoEn: Date.now(),
    };
    setEventos((prev) => ({ ...prev, [id]: ev }));
    setEventoActualId(id);
    alert(`Evento ${id} abierto`);
  }

  function cerrarEvento() {
    if (!eventoActual) return;
    setEventos((prev) => ({
      ...prev,
      [eventoActual.id]: { ...eventoActual, estado: 'CERRADO' },
    }));
    setEventoActualId(null);
    alert(`Evento ${eventoActual.id} cerrado`);
  }

  // ===== Verificación y redención =====
  async function verificarYRedimir(token: string) {
    try {
      setLastToken(token);
      setScanMsg('Verificando...');

      // --- MODO DEV: token "EVT:<eventId>" pasa directo si existe local y está ABIERTO
      if (DEV_MODE && token.startsWith('EVT:')) {
        const evId = token.slice(4).trim();
        setLastPayload({ devMode: true, eventId: evId });
        const ev = eventos[evId];
        if (!ev)
          return setScanMsg(`(DEV) Evento no encontrado localmente: ${evId}`);
        if (ev.estado !== 'ABIERTO')
          return setScanMsg(`(DEV) Evento ${evId} está ${ev.estado}`);
        setScanMsg(`✅ (DEV) Canje válido para el evento ${ev.id}`);
        return;
      }

      // --- Flujo real: token firmado vía backend
      const url = `${HMAC_URL}?action=${
        API_PATHS.verify
      }&token=${encodeURIComponent(token)}`;
      const r = await fetch(url);
      const data = await r.json();
      setLastPayload(data);

      if (!data?.ok) {
        setScanMsg(data?.msg ?? 'Token inválido.');
        return;
      }
      if (data.exp && Date.now() > data.exp) {
        setScanMsg('El código expiró. Pide uno nuevo en recepción.');
        return;
      }

      const evId = data.eventId as string;
      if (!evId) {
        setScanMsg('El verificador no envió eventId.');
        return;
      }
      const ev = eventos[evId];
      if (!ev) {
        setScanMsg(
          `Evento no disponible en esta estación. ID recibido: ${evId}. ` +
            `Abre este mismo evento aquí (persistencia local) o sincroniza.`
        );
        return;
      }
      if (ev.estado !== 'ABIERTO') {
        setScanMsg(`Evento ${ev.id} no disponible (estado: ${ev.estado}).`);
        return;
      }

      setScanMsg(`✅ Canje válido para el evento ${ev.id}`);
      // TODO: registrar redención en tu backend/Sheets
    } catch (e) {
      console.error(e);
      setScanMsg('Error verificando el código.');
    }
  }

  // Llega token desde QR o input manual
  const onScanResult = (txt: string) => {
    if (!txt) return;
    let token = txt.trim();
    try {
      const u = new URL(token);
      const t = u.searchParams.get('token');
      if (t) token = t;
    } catch {
      // no era URL; tratamos token literal
    }
    setUsarCamara(false); // apaga la cámara al leer algo
    verificarYRedimir(token);
  };

  // ===== UI =====
  return (
    <div
      style={{
        padding: 16,
        maxWidth: 1100,
        margin: '0 auto',
        color: '#eaeaea',
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, Arial',
      }}
    >
      <header
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'center',
          marginBottom: 12,
        }}
      >
        <h2 style={{ margin: 0 }}>Casino – Operación</h2>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
          <label>
            Sede:&nbsp;
            <select value={sede} onChange={(e) => setSede(e.target.value)}>
              <option>Principal</option>
              <option>Secundaria</option>
            </select>
          </label>
          <label>
            Usuario:&nbsp;
            <select
              value={usuario.id}
              onChange={(e) => {
                const u =
                  seedUsuarios.find((x) => x.id === e.target.value) ||
                  seedUsuarios[0];
                setUsuario(u);
              }}
            >
              {seedUsuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre} ({u.rol})
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {/* Abrir evento */}
      <section
        style={{
          border: '1px solid #333',
          borderRadius: 10,
          padding: 12,
          marginBottom: 12,
        }}
      >
        <h3 style={{ marginTop: 0 }}>Abrir evento BONO</h3>
        <div
          style={{
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <input
            type="number"
            value={montoBono}
            onChange={(e) => setMontoBono(parseInt(e.target.value || '0'))}
            placeholder="Monto del bono (ej. 10000)"
            style={{ width: 220 }}
          />
          <input
            type="url"
            value={imgFondo}
            onChange={(e) => setImgFondo(e.target.value)}
            placeholder="URL imagen fondo (opcional)"
            style={{ minWidth: 260, flex: 1 }}
          />
          <button onClick={abrirEventoBono}>Abrir BONO</button>
          {eventoActual?.id && (
            <button onClick={cerrarEvento} style={{ opacity: 0.85 }}>
              Cerrar evento actual
            </button>
          )}
        </div>
      </section>

      {/* Eventos abiertos */}
      <section
        style={{
          border: '1px solid #333',
          borderRadius: 10,
          padding: 12,
          marginBottom: 12,
        }}
      >
        <h3 style={{ marginTop: 0 }}>Eventos abiertos</h3>
        {Object.values(eventos).filter((e) => e.estado === 'ABIERTO').length ===
        0 ? (
          <i>No hay eventos abiertos.</i>
        ) : (
          Object.values(eventos)
            .filter((e) => e.estado === 'ABIERTO')
            .map((e) => (
              <div
                key={e.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 16,
                  padding: '8px 0',
                  borderTop: '1px solid #222',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 240 }}>
                  <b>{e.tipo}</b> · {e.concepto} — <code>{e.id}</code>
                </div>
                <button
                  onClick={() => setEventoActualId(e.id)}
                  style={{
                    background: eventoActualId === e.id ? '#444' : '#222',
                    border: '1px solid #555',
                    padding: '6px 10px',
                    borderRadius: 8,
                  }}
                >
                  {eventoActualId === e.id
                    ? 'Usar en caja (activo)'
                    : 'Usar en caja'}
                </button>
                <div style={{ marginLeft: 'auto' }}>
                  {/* QR DEV: representa un token válido "EVT:<id>" */}
                  <QRCodeCanvas value={`EVT:${e.id}`} size={96} />
                </div>
              </div>
            ))
        )}
      </section>

      {/* Caja / Scanner */}
      <section
        style={{ border: '1px solid #333', borderRadius: 10, padding: 12 }}
      >
        <h3 style={{ marginTop: 0 }}>Caja – Escanear / Cargar</h3>

        <div
          style={{
            display: 'flex',
            gap: 12,
            alignItems: 'center',
            marginBottom: 8,
            flexWrap: 'wrap',
          }}
        >
          <label style={{ userSelect: 'none' }}>
            <input
              type="checkbox"
              checked={usarCamara}
              onChange={(e) => setUsarCamara(e.target.checked)}
            />{' '}
            Usar cámara
          </label>

          <input
            placeholder="Pega token o URL con ?token="
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            style={{ width: 420, maxWidth: '100%' }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && manualToken.trim())
                onScanResult(manualToken.trim());
            }}
          />
          <button
            disabled={!manualToken.trim()}
            onClick={() => onScanResult(manualToken.trim())}
          >
            Cargar
          </button>
        </div>

        {usarCamara && (
          <div style={{ marginTop: 8 }}>
            <QrScanner
              active={usarCamara}
              onResult={(txt) => onScanResult(txt)}
              onError={(e) => console.log('scan err', e)}
            />
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <b>Estado:</b> {scanMsg || '—'}
        </div>
      </section>

      {/* Debug (solo en DEV_MODE) */}
      {DEV_MODE && (
        <section
          style={{
            border: '1px solid #333',
            borderRadius: 10,
            padding: 12,
            marginTop: 12,
          }}
        >
          <h3 style={{ marginTop: 0 }}>Debug</h3>
          <div
            style={{
              display: 'flex',
              gap: 12,
              marginBottom: 8,
              flexWrap: 'wrap',
            }}
          >
            <button
              onClick={() => {
                if (!eventoActual) return alert('No hay evento abierto.');
                const testToken = `EVT:${eventoActual.id}`;
                navigator.clipboard.writeText(testToken);
                alert(
                  `Copiado token de prueba:\n${testToken}\nEscanéalo o pégalo (modo DEV).`
                );
              }}
            >
              Copiar token (DEV) del evento actual
            </button>
            <button
              onClick={() => {
                console.clear();
                console.log('EVENTOS:', eventos);
                console.log('EVENTO ACTUAL:', eventoActual);
                alert('Mira la consola del navegador (F12).');
              }}
              style={{ opacity: 0.85 }}
            >
              Volcar estado en consola
            </button>
          </div>

          <div>
            <div>
              <b>Último token leído:</b> <code>{lastToken || '(ninguno)'}</code>
            </div>
            <div style={{ marginTop: 6 }}>
              <b>Última respuesta backend / payload:</b>
              <pre
                style={{
                  background: '#111',
                  color: '#9ef',
                  padding: 8,
                  borderRadius: 6,
                  maxHeight: 220,
                  overflow: 'auto',
                }}
              >
                {JSON.stringify(lastPayload, null, 2)}
              </pre>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
