import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

type Settings = {
  fanOnTemperature: number;
  fanOffTemperature: number;
  fanOnHumidity: number;
  fanOffHumidity: number;
  attentionHumidity: number;
  highHumidity: number;
  attentionSeconds: number;
  highSeconds: number;
};
type Reading = {
  id: number;
  measuredAt: string;
  receivedAt: string;
  temperature: number | null;
  humidity: number | null;
  sensorValid: boolean;
  fanOn: boolean;
  level: string;
  elevatedSeconds: number;
  configVersion: number;
};
type Configuration = {
  version: number;
  status: string;
  appliedAt: string | null;
  payload: Settings;
};
type Status = {
  deviceId: string;
  source: string;
  connection: string;
  mqttConnected: boolean;
  lastReading: Reading | null;
  lastLiveReceivedAt: string | null;
  configuration: { desired: Configuration; applied: Configuration | null };
};
type Point = {
  measuredAt: string;
  temperature: number | null;
  humidity: number | null;
};
type History = {
  points: Point[];
  recent: Reading[];
  bucketSeconds: number;
  totals: {
    _count: number;
    _avg: { temperature: number | null; humidity: number | null };
    _min: { temperature: number | null; humidity: number | null };
    _max: { temperature: number | null; humidity: number | null };
  };
};
type Alert = {
  id: number;
  level: string;
  message: string;
  startedAt: string;
  endedAt: string | null;
};
type Page = "overview" | "history" | "alerts" | "settings";
type IconName =
  | "leaf"
  | "grid"
  | "chart"
  | "bell"
  | "settings"
  | "thermometer"
  | "drop"
  | "fan"
  | "signal"
  | "arrow"
  | "logout"
  | "check"
  | "clock"
  | "alert"
  | "signalOff";
const paths: Record<IconName, React.ReactNode> = {
  leaf: (
    <>
      <path d="M20 4C8 3 3 8 5 15c6 5 15 1 15-11Z" />
      <path d="M4 21 15 10M8 17v-5m0 5h5" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  chart: (
    <>
      <path d="M4 3v17h17M8 15l4-5 4 3 5-8" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="3" />
      <circle cx="15" cy="17" r="3" />
    </>
  ),
  thermometer: (
    <>
      <path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 8v9" />
      <circle cx="12" cy="18" r="1" />
    </>
  ),
  drop: (
    <path d="M12 2s-7 8-7 13a7 7 0 0 0 14 0c0-5-7-13-7-13ZM8 15a4 4 0 0 0 4 4" />
  ),
  fan: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M10 10C3 4 12 0 13 5l-1 5m2 0c6-7 10 2 5 3l-5-1m0 2c7 6-2 10-3 5l1-5m-2 0c-6 7-10-2-5-3l5 1" />
    </>
  ),
  signal: (
    <>
      <path d="M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0M9 16a5 5 0 0 1 6 0" />
      <circle cx="12" cy="20" r=".5" />
    </>
  ),
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  logout: (
    <>
      <path d="M10 4H4v16h6m4-12 4 4-4 4m-6-4h12" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  alert: (
    <>
      <path d="M10.3 4.2 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4.5m0 3.2v.1" />
    </>
  ),
  signalOff: (
    <>
      <path d="M3 8a15 15 0 0 1 6.5-3.1M14.5 4.9A15 15 0 0 1 21 8M6 12a10 10 0 0 1 3-1.7M18 12a10 10 0 0 0-2.4-1.5M9 16a5 5 0 0 1 6 0M3 3l18 18" />
      <circle cx="12" cy="20" r=".5" />
    </>
  ),
};
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  const body = await response.json();
  if (!response.ok)
    throw new ApiError(
      body.message || "Não foi possível carregar os dados.",
      response.status,
    );
  return body;
}
const time = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "Sem comunicação";
const dateTime = (value: string) =>
  new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const number = (value: number | null | undefined, digits = 1) =>
  value == null
    ? "—"
    : value.toLocaleString("pt-BR", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
const levelName: Record<string, string> = {
  normal: "Normal",
  attention: "Atenção",
  high: "Alerta alto",
  unknown: "Sem leitura válida",
  offline: "Sem comunicação",
  "sensor-failure": "Falha no sensor",
};
const levelIcon: Record<string, IconName> = {
  normal: "check",
  attention: "bell",
  high: "alert",
  "sensor-failure": "alert",
  offline: "signalOff",
};

const brandIcon = "/brand/agroguard-icon.png";
const brandLogo = "/brand/agroguard-logo.png";

function BrandLogo({ className = "" }: { className?: string }) {
  return (
    <img
      className={`brand-logo ${className}`.trim()}
      src={brandLogo}
      alt="AgroGuard — Monitoramento inteligente para sua estufa"
      width={960}
      height={280}
    />
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <img src={brandIcon} alt="" width={34} height={34} />
      </span>
      <div>
        <b>Agro</b>
        <span>Guard</span>
        <small>MONITORAMENTO INTELIGENTE</small>
      </div>
    </div>
  );
}
function Badge({
  level,
  children,
}: {
  level: string;
  children?: React.ReactNode;
}) {
  return (
    <span className={`badge ${level}`}>
      <i />
      {children || levelName[level] || level}
    </span>
  );
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="login-shell">
      <div className="login-story">
        <Brand />
        <div>
          <span className="eyebrow light">CUIDADO QUE CONECTA</span>
          <h1>
            Seu cultivo,
            <br />
            em boas condições.
          </h1>
          <p>
            Acompanhe o ambiente da sua estufa e transforme dados em cuidado, de
            onde estiver.
          </p>
          <div className="login-illustration">
            <span className="login-emblem">
              <img src={brandIcon} alt="" width={150} height={150} />
            </span>
            <span className="orbit one" />
            <span className="orbit two" />
          </div>
        </div>
        <small>PROJETO ACADÊMICO · INTERNET DAS COISAS</small>
      </div>
      <div className="login-form">
        <div className="login-card">
          <BrandLogo className="login-logo" />
          <span className="eyebrow">BEM-VINDO AO AGROGUARD</span>
          <h2>Acesse sua estufa</h2>
          <p>
            Entre com a senha do responsável para acompanhar o monitoramento.
          </p>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              try {
                await api("/login", {
                  method: "POST",
                  body: JSON.stringify({ password }),
                });
                onLogin();
              } catch (error) {
                setError((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label htmlFor="password">Senha de acesso</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Digite sua senha"
            />
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <button className="primary login-button" disabled={busy}>
              {busy ? "Entrando…" : "Entrar no AgroGuard"}
              <Icon name="arrow" size={18} />
            </button>
          </form>
          <p className="login-note">
            <Icon name="signal" size={17} /> Conectado ao servidor local do
            projeto
          </p>
        </div>
      </div>
    </div>
  );
}

type Limit = {
  value: number;
  label: string;
  tone: "attention" | "high" | "fan";
};
const limitColor: Record<Limit["tone"], string> = {
  attention: "#8f6200",
  high: "#b3401f",
  fan: "#5f6e63",
};
const limitText = (value: number) =>
  number(value, Number.isInteger(value) ? 0 : 1);
const duration = (seconds: number) =>
  seconds < 60
    ? `${seconds} s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)} min ${seconds % 60} s`
      : seconds < 86400
        ? `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`
        : `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
const chartTime = (value: number, long: boolean) =>
  new Date(value).toLocaleString(
    "pt-BR",
    long
      ? { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }
      : { hour: "2-digit", minute: "2-digit" },
  );

function LimitScale({
  value,
  min,
  max,
  zones,
  marks,
  unit,
  label,
}: {
  value: number | null;
  min: number;
  max: number;
  zones: Array<{ from: number; to: number; tone: string }>;
  marks: number[];
  unit: string;
  label: string;
}) {
  const share = (v: number) =>
    ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100;
  return (
    <div className="limit-scale" role="img" aria-label={label}>
      <div className="scale-track">
        <div className="scale-zones">
          {zones.map((zone) => (
            <span
              key={zone.tone}
              className={`scale-zone ${zone.tone}`}
              style={{
                left: `${share(zone.from)}%`,
                width: `${share(zone.to) - share(zone.from)}%`,
              }}
            />
          ))}
        </div>
        {value !== null && (
          <span className="scale-marker" style={{ left: `${share(value)}%` }} />
        )}
      </div>
      <div className="scale-marks" aria-hidden="true">
        {marks.map((mark) => (
          <span key={mark} style={{ left: `${share(mark)}%` }}>
            {limitText(mark)}
            {unit}
          </span>
        ))}
      </div>
    </div>
  );
}

function TemperatureScale({
  value,
  limits,
}: {
  value: number | null;
  limits: Settings;
}) {
  const on = limits.fanOnTemperature;
  const off = limits.fanOffTemperature;
  const min = Math.floor(Math.min(off - 8, (value ?? off) - 2));
  const max = Math.ceil(Math.max(on + 6, (value ?? on) + 2));
  return (
    <LimitScale
      value={value}
      min={min}
      max={max}
      zones={[
        { from: min, to: off, tone: "cool" },
        { from: off, to: on, tone: "band" },
        { from: on, to: max, tone: "warm" },
      ]}
      marks={[off, on]}
      unit=" °C"
      label={`Temperatura em relação aos limites: ventilação liga em ${limitText(on)} °C e desliga em ${limitText(off)} °C.`}
    />
  );
}

function HumidityScale({
  value,
  limits,
}: {
  value: number | null;
  limits: Settings;
}) {
  const attention = limits.attentionHumidity;
  const high = limits.highHumidity;
  const min = Math.max(
    0,
    Math.floor(Math.min(attention - 30, (value ?? 100) - 5)),
  );
  return (
    <LimitScale
      value={value}
      min={min}
      max={100}
      zones={[
        { from: min, to: attention, tone: "ok" },
        { from: attention, to: high, tone: "attention" },
        { from: high, to: 100, tone: "high" },
      ]}
      marks={[attention, high]}
      unit="%"
      label={`Umidade em relação aos limites: atenção a partir de ${limitText(attention)}% e alerta alto a partir de ${limitText(high)}%.`}
    />
  );
}

function environmentSummary(
  level: string,
  reading: Reading | null | undefined,
  limits: Settings,
): {
  title: string;
  text: string;
  progress?: { value: number; max: number };
} {
  if (level === "offline")
    return {
      title: "Sem comunicação",
      text: "Os dados anteriores permanecem no histórico. Aguarde uma nova comunicação.",
    };
  if (level === "sensor-failure")
    return {
      title: "Falha no sensor",
      text: "A leitura atual é inválida. Verifique o sensor e suas conexões.",
    };
  const humidity = reading?.humidity ?? 0;
  const elapsed = reading?.elevatedSeconds ?? 0;
  const attention = limitText(limits.attentionHumidity);
  const high = limitText(limits.highHumidity);
  if (level === "high")
    return {
      title: "Alerta alto de umidade",
      text: `Umidade em ${number(humidity)}%, acima de ${high}% por pelo menos ${duration(limits.highSeconds)}. Verifique a ventilação e as condições da estufa.`,
    };
  if (level === "attention")
    return {
      title: "Atenção: umidade elevada",
      text:
        humidity >= limits.highHumidity
          ? `Umidade em ${number(humidity)}%, acima do limite de alerta alto (${high}%). O alerta alto é emitido após ${duration(limits.highSeconds)} contínuos acima desse limite.`
          : `Umidade acima de ${attention}% há ${duration(elapsed)}. O alerta alto exige ${high}% por ${duration(limits.highSeconds)}.`,
    };
  if (humidity >= limits.attentionHumidity)
    return {
      title: "Umidade acima do limite de atenção",
      text: `Acima de ${attention}% há ${duration(elapsed)}. Se continuar, o estado passa para atenção.`,
      progress: { value: elapsed, max: limits.attentionSeconds },
    };
  return {
    title: "Condições ambientais dentro dos limites",
    text: `Umidade abaixo de ${attention}% e leituras válidas do sensor.`,
  };
}

function Chart({
  points,
  metric,
  limits,
  bucketSeconds,
}: {
  points: Point[];
  metric: "temperature" | "humidity";
  limits: Limit[];
  bucketSeconds: number;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  const [hover, setHover] = useState<Point | null>(null);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(260, Math.round(entry.contentRect.width))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const color = metric === "temperature" ? "#b8692f" : "#1f7f75";
  const unit = metric === "temperature" ? " °C" : "%";
  const valid = points.filter((p) => p[metric] !== null);
  if (!valid.length)
    return (
      <div className="chart" ref={frame}>
        <div className="chart-empty">
          <Icon name="chart" size={32} />
          <p>Aguardando medições válidas neste período.</p>
        </div>
      </div>
    );
  const height = 250;
  const left = 46;
  const right = width - 16;
  const top = 16;
  const bottom = height - 34;
  const bounds = [...valid.map((p) => p[metric]!), ...limits.map((l) => l.value)];
  let minimum = Math.floor(Math.min(...bounds) - 2);
  let maximum = Math.ceil(Math.max(...bounds) + 2);
  if (metric === "humidity") {
    minimum = Math.max(0, minimum);
    maximum = Math.min(100, maximum);
  }
  const first = new Date(points[0].measuredAt).getTime();
  const last = new Date(points[points.length - 1].measuredAt).getTime();
  const xAt = (t: number) =>
    left + ((t - first) / Math.max(1, last - first)) * (right - left);
  const x = (p: Point) => xAt(new Date(p.measuredAt).getTime());
  const yAt = (v: number) =>
    bottom - ((v - minimum) / (maximum - minimum)) * (bottom - top);
  // Pontos são médias por intervalo; só uma lacuna maior que alguns intervalos indica falta de dados.
  const maxGap = Math.max(60, bucketSeconds * 2.5) * 1000;
  let d = "";
  let penDown = false;
  points.forEach((p, index) => {
    const gap =
      index > 0 &&
      new Date(p.measuredAt).getTime() -
        new Date(points[index - 1].measuredAt).getTime() >
        maxGap;
    if (p[metric] === null) {
      penDown = false;
      return;
    }
    d += `${penDown && !gap ? "L" : "M"}${x(p)},${yAt(p[metric]!)} `;
    penDown = true;
  });
  const longLabels = last - first > 20 * 3_600_000;
  const tickCount =
    first === last
      ? 1
      : Math.max(2, Math.min(6, Math.floor((right - left) / 120) + 1));
  const xTicks = Array.from({ length: tickCount }, (_, i) =>
    tickCount === 1 ? first : first + ((last - first) * i) / (tickCount - 1),
  );
  const hovered = hover && hover[metric] !== null ? hover : null;
  const tipX = hovered ? x(hovered) : 0;
  const tipWidth = 150;
  const tipLeft =
    tipX + 12 + tipWidth > right ? tipX - 12 - tipWidth : tipX + 12;
  return (
    <div className="chart" ref={frame}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Histórico de ${metric === "temperature" ? "temperatura em graus Celsius" : "umidade em porcentagem"}`}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - rect.left) / rect.width) * width;
          let nearest = valid[0];
          for (const p of valid)
            if (Math.abs(x(p) - px) < Math.abs(x(nearest) - px)) nearest = p;
          setHover(nearest);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 1, 2, 3].map((tick) => {
          const value = maximum - (tick / 3) * (maximum - minimum);
          const yPos = yAt(value);
          return (
            <g key={tick}>
              <line
                x1={left}
                x2={right}
                y1={yPos}
                y2={yPos}
                stroke="#e4eae3"
                strokeDasharray="4 5"
              />
              <text x={left - 10} y={yPos + 4} textAnchor="end">
                {number(value, 0)}
              </text>
            </g>
          );
        })}
        {limits.map((limit) => {
          if (limit.value < minimum || limit.value > maximum) return null;
          const yPos = yAt(limit.value);
          return (
            <g key={limit.label}>
              <line
                x1={left}
                x2={right}
                y1={yPos}
                y2={yPos}
                stroke={limitColor[limit.tone]}
                strokeDasharray="7 5"
                strokeWidth="1.3"
              />
              <text
                className="limit-label"
                x={right}
                y={yPos - 7 > top + 6 ? yPos - 7 : yPos + 16}
                textAnchor="end"
                style={{ fill: limitColor[limit.tone] }}
              >
                {limit.label}
              </text>
            </g>
          );
        })}
        <path
          d={d}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {valid.length <= 60 &&
          valid.map((p) => (
            <circle
              key={p.measuredAt}
              cx={x(p)}
              cy={yAt(p[metric]!)}
              r="3"
              fill={color}
            />
          ))}
        {xTicks.map((t, i) => (
          <text
            key={i}
            x={xAt(t)}
            y={height - 10}
            textAnchor={
              i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle"
            }
          >
            {chartTime(t, longLabels)}
          </text>
        ))}
        {hovered && (
          <g className="chart-hover" pointerEvents="none">
            <line x1={tipX} x2={tipX} y1={top} y2={bottom} />
            <circle cx={tipX} cy={yAt(hovered[metric]!)} r="5" fill={color} />
            <rect x={tipLeft} y={top} width={tipWidth} height={50} rx="8" />
            <text className="tip-value" x={tipLeft + 12} y={top + 21}>
              {number(hovered[metric])}
              {unit}
            </text>
            <text x={tipLeft + 12} y={top + 39}>
              {dateTime(hovered.measuredAt)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}

type SettingKey = keyof Settings;
// Mesmos intervalos de configurationSchema (shared/domain.ts), para avisar antes de enviar.
const fieldRules: Record<
  SettingKey,
  { min: number; max: number; unit: "°C" | "%" | "s" }
> = {
  fanOnTemperature: { min: 5, max: 50, unit: "°C" },
  fanOffTemperature: { min: 0, max: 49, unit: "°C" },
  fanOnHumidity: { min: 30, max: 100, unit: "%" },
  fanOffHumidity: { min: 20, max: 99, unit: "%" },
  attentionHumidity: { min: 20, max: 99, unit: "%" },
  highHumidity: { min: 21, max: 100, unit: "%" },
  attentionSeconds: { min: 5, max: 86400, unit: "s" },
  highSeconds: { min: 10, max: 172800, unit: "s" },
};
const settingKeys = Object.keys(fieldRules) as SettingKey[];
const withUnit = (value: number, unit: string) =>
  unit === "%"
    ? `${limitText(value)}%`
    : unit === "s"
      ? duration(value)
      : `${limitText(value)} ${unit}`;
const toForm = (settings: Settings) =>
  Object.fromEntries(
    settingKeys.map((key) => [key, String(settings[key])]),
  ) as Record<SettingKey, string>;
const parseField = (raw: string) => {
  const value = Number(raw);
  return raw.trim() !== "" && Number.isFinite(value) ? value : null;
};

function validateSettings(form: Record<SettingKey, string>) {
  const errors: Partial<Record<SettingKey, string>> = {};
  const values = {} as Settings;
  for (const key of settingKeys) {
    const rule = fieldRules[key];
    const value = parseField(form[key]);
    if (value === null) errors[key] = "Informe um valor.";
    else if (rule.unit === "s" && !Number.isInteger(value))
      errors[key] = "Use um número inteiro de segundos.";
    else if (value < rule.min || value > rule.max)
      errors[key] =
        `Use um valor entre ${withUnit(rule.min, rule.unit)} e ${withUnit(rule.max, rule.unit)}.`;
    values[key] = value ?? NaN;
  }
  const relate = (
    target: SettingKey,
    other: SettingKey,
    valid: boolean,
    message: string,
  ) => {
    if (!errors[target] && !errors[other] && !valid) errors[target] = message;
  };
  relate(
    "fanOffTemperature",
    "fanOnTemperature",
    values.fanOffTemperature < values.fanOnTemperature,
    `Precisa ser menor que a temperatura de acionamento (${withUnit(values.fanOnTemperature, "°C")}).`,
  );
  relate(
    "fanOffHumidity",
    "fanOnHumidity",
    values.fanOffHumidity < values.fanOnHumidity,
    `Precisa ser menor que a umidade de acionamento (${withUnit(values.fanOnHumidity, "%")}).`,
  );
  relate(
    "highHumidity",
    "attentionHumidity",
    values.highHumidity > values.attentionHumidity,
    `Precisa ser maior que a umidade de atenção (${withUnit(values.attentionHumidity, "%")}).`,
  );
  relate(
    "highSeconds",
    "attentionSeconds",
    values.highSeconds > values.attentionSeconds,
    `Precisa ser maior que o tempo de atenção (${withUnit(values.attentionSeconds, "s")}).`,
  );
  return { errors, values: Object.keys(errors).length ? null : values };
}

function SettingField({
  id,
  label,
  value,
  saved,
  applied,
  error,
  onChange,
}: {
  id: SettingKey;
  label: string;
  value: string;
  saved: number;
  applied: number | undefined;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const rule = fieldRules[id];
  const changed = parseField(value) !== saved;
  return (
    <label
      className={`setting-field ${changed ? "changed" : ""} ${error ? "invalid" : ""}`}
    >
      <span>{label}</span>
      <span className="input-unit">
        <input
          type="number"
          inputMode="decimal"
          step={rule.unit === "s" ? "1" : "0.1"}
          value={value}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-meta`}
          onChange={(e) => onChange(e.target.value)}
        />
        <span>{rule.unit}</span>
      </span>
      <small id={`${id}-meta`} className="setting-meta">
        {error ??
          (changed
            ? `Valor salvo: ${withUnit(saved, rule.unit)}`
            : applied !== undefined && applied !== saved
              ? `Em uso no dispositivo: ${withUnit(applied, rule.unit)}`
              : rule.unit === "s" && saved >= 60
                ? duration(saved)
                : " ")}
      </small>
    </label>
  );
}

function HysteresisBar({
  off,
  on,
  unit,
}: {
  off: number | null;
  on: number | null;
  unit: "°C" | "%";
}) {
  if (off === null || on === null || off >= on)
    return (
      <p className="hysteresis-note">
        Corrija os limites para ver o comportamento da ventilação.
      </p>
    );
  return (
    <div className="hysteresis">
      <div className="hysteresis-bar" aria-hidden="true">
        <span className="off">Pode desligar</span>
        <span className="hold">Mantém o estado</span>
        <span className="on">Liga</span>
      </div>
      <div className="hysteresis-marks" aria-hidden="true">
        <span style={{ left: "33.333%" }}>{withUnit(off, unit)}</span>
        <span style={{ left: "66.666%" }}>{withUnit(on, unit)}</span>
      </div>
      <p className="hysteresis-note">
        Entre {withUnit(off, unit)} e {withUnit(on, unit)}, a ventilação mantém
        o estado anterior. Isso evita que o relé ligue e desligue sem parar.
      </p>
    </div>
  );
}

function SettingsPage({
  status,
  refresh,
  notify,
}: {
  status: Status;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const desired = status.configuration.desired;
  const applied = status.configuration.applied;
  const [form, setForm] = useState(() => toForm(desired.payload));
  const [version] = useState(desired.version);
  const [busy, setBusy] = useState(false);
  const { errors, values } = validateSettings(form);
  const dirty = settingKeys.some(
    (key) => parseField(form[key]) !== desired.payload[key],
  );
  const pending = desired.status !== "applied";
  const inUse = pending && applied ? applied.payload : undefined;
  const field = (key: SettingKey, label: string) => (
    <SettingField
      id={key}
      label={label}
      value={form[key]}
      saved={desired.payload[key]}
      applied={inUse?.[key]}
      error={errors[key]}
      onChange={(value) => setForm({ ...form, [key]: value })}
    />
  );
  return (
    <>
      <div className="notice">
        <Icon name="bell" />
        <div>
          <strong>Parâmetros de demonstração</strong>
          <p>
            Os limites e tempos devem ser justificados para o cultivo escolhido.
            Os alertas indicam condições ambientais, sem diagnosticar doenças.
          </p>
        </div>
      </div>
      <form
        className="settings-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (!values || !dirty) return;
          setBusy(true);
          try {
            await api("/config", {
              method: "PUT",
              body: JSON.stringify({
                expectedVersion: version,
                settings: values,
              }),
            });
            await refresh();
            notify("Configuração salva. Aguarde a confirmação do dispositivo.");
          } catch (error) {
            notify((error as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <section
          className={`environment-strip toned ${pending ? "attention" : "normal"}`}
        >
          <span className="environment-icon">
            <Icon name={pending ? "clock" : "check"} size={22} />
          </span>
          <div className="environment-text">
            <strong>
              {pending
                ? `Versão ${desired.version} aguardando o dispositivo`
                : `Versão ${desired.version} aplicada pelo dispositivo`}
            </strong>
            <p>
              {!pending
                ? desired.appliedAt
                  ? `Confirmada em ${dateTime(desired.appliedAt)}. As regras abaixo estão em vigor.`
                  : "As regras abaixo estão em vigor."
                : applied
                  ? `O dispositivo continua usando a versão ${applied.version} até confirmar. Os campos com valores diferentes mostram o que está em uso.`
                  : "O dispositivo ainda não confirmou nenhuma configuração."}
            </p>
          </div>
          <Badge level={pending ? "attention" : "normal"}>
            {pending ? "Pendente" : "Aplicada"}
          </Badge>
        </section>
        <section className="panel settings-group">
          <div className="panel-heading">
            <div>
              <h3>Ventilação</h3>
              <p>
                Liga quando a temperatura <strong>ou</strong> a umidade atinge o
                limite de acionamento. Desliga somente quando{" "}
                <strong>as duas</strong> estão no limite de desligamento ou
                abaixo.
              </p>
            </div>
            <Icon name="fan" size={20} />
          </div>
          <div className="rule-grid">
            <div className="rule">
              <h4>Temperatura</h4>
              <div className="rule-fields">
                {field("fanOnTemperature", "Liga em")}
                {field("fanOffTemperature", "Desliga em")}
              </div>
              <HysteresisBar
                off={parseField(form.fanOffTemperature)}
                on={parseField(form.fanOnTemperature)}
                unit="°C"
              />
            </div>
            <div className="rule">
              <h4>Umidade</h4>
              <div className="rule-fields">
                {field("fanOnHumidity", "Liga em")}
                {field("fanOffHumidity", "Desliga em")}
              </div>
              <HysteresisBar
                off={parseField(form.fanOffHumidity)}
                on={parseField(form.fanOnHumidity)}
                unit="%"
              />
            </div>
          </div>
        </section>
        <section className="panel settings-group">
          <div className="panel-heading">
            <div>
              <h3>Alertas de umidade</h3>
              <p>
                O estado muda quando a umidade permanece acima do limite durante
                todo o tempo definido, sem interrupção.
              </p>
            </div>
            <Icon name="bell" size={20} />
          </div>
          <div className="rule-grid">
            <div className="rule">
              <h4>
                <span className="event-dot attention" />
                Atenção
              </h4>
              <div className="rule-fields">
                {field("attentionHumidity", "Umidade a partir de")}
                {field("attentionSeconds", "Tempo contínuo")}
              </div>
            </div>
            <div className="rule">
              <h4>
                <span className="event-dot high" />
                Alerta alto
              </h4>
              <div className="rule-fields">
                {field("highHumidity", "Umidade a partir de")}
                {field("highSeconds", "Tempo contínuo")}
              </div>
            </div>
          </div>
          {values && (
            <div className="alert-preview">
              <span>Faixas resultantes</span>
              <HumidityScale value={null} limits={values} />
            </div>
          )}
        </section>
        <div className={`settings-actions ${dirty ? "dirty" : ""}`}>
          <p>
            {!dirty
              ? "Nenhuma alteração. Ajuste os valores para criar uma nova versão."
              : values
                ? "Há alterações não salvas. Elas só valem após a confirmação do dispositivo."
                : "Corrija os campos destacados para salvar."}
          </p>
          <div>
            {dirty && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setForm(toForm(desired.payload))}
              >
                Descartar alterações
              </button>
            )}
            <button className="primary" disabled={busy || !dirty || !values}>
              {busy ? "Salvando…" : "Salvar configuração"}
            </button>
          </div>
        </div>
      </form>
      <div className="panel device-details">
        <h3>Dispositivo conectado</h3>
        <dl>
          <div>
            <dt>Identificação</dt>
            <dd>{status.deviceId}</dd>
          </div>
          <div>
            <dt>Origem dos dados</dt>
            <dd>ESP32 físico</dd>
          </div>
          <div>
            <dt>Versão aplicada</dt>
            <dd>
              {status.configuration.applied
                ? `v${status.configuration.applied.version}`
                : "Aguardando confirmação"}
            </dd>
          </div>
          <div>
            <dt>Broker MQTT</dt>
            <dd>{status.mqttConnected ? "Conectado" : "Desconectado"}</dd>
          </div>
        </dl>
      </div>
    </>
  );
}

const elapsedSeconds = (from: string, to: number) =>
  Math.max(0, Math.round((to - new Date(from).getTime()) / 1000));
const dayLabel = (value: string, now: number) => {
  const day = new Date(value).toDateString();
  if (day === new Date(now).toDateString()) return "Hoje";
  if (day === new Date(now - 86_400_000).toDateString()) return "Ontem";
  return new Date(value).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  });
};

function AlertsPage({ alerts }: { alerts: Alert[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const open = alerts.filter((a) => !a.endedAt);
  const closed = alerts.filter((a) => a.endedAt);
  // O servidor encerra o alerta anterior e abre o seguinte na mesma transição de estado.
  const endReason = (alert: Alert) => {
    const end = new Date(alert.endedAt!).getTime();
    const next = alerts.find(
      (b) =>
        b.id > alert.id &&
        Math.abs(new Date(b.startedAt).getTime() - end) < 2000,
    );
    if (next?.level === alert.level) return "Encerrado e reaberto em seguida";
    if (next) return `Mudou para ${levelName[next.level] ?? next.level}`;
    if (alert.level === "offline") return "Comunicação restabelecida";
    if (alert.level === "sensor-failure") return "Sensor voltou a ler";
    return "Voltou à condição normal";
  };
  const days: Array<{ label: string; items: Alert[] }> = [];
  for (const alert of closed) {
    const label = dayLabel(alert.startedAt, now);
    const group = days[days.length - 1];
    if (group?.label === label) group.items.push(alert);
    else days.push({ label, items: [alert] });
  }
  return (
    <>
      <section className="panel alerts-open-panel">
        <div className="panel-heading">
          <div>
            <h3>Em acompanhamento</h3>
            <p>Condição que ainda está ativa no dispositivo</p>
          </div>
          <Badge level={open.length ? "attention" : "normal"}>
            {open.length ? "Requer atenção" : "Sem alertas ativos"}
          </Badge>
        </div>
        <div className="alert-open-list">
          {open.map((a) => (
            <article
              key={a.id}
              className={`environment-strip toned ${a.level}`}
            >
              <span className="environment-icon">
                <Icon name={levelIcon[a.level] ?? "bell"} size={22} />
              </span>
              <div className="environment-text">
                <strong>{levelName[a.level] ?? a.level}</strong>
                <p>{a.message}</p>
                <small className="alert-since">
                  Aberto há {duration(elapsedSeconds(a.startedAt, now))} ·
                  desde {dateTime(a.startedAt)}
                </small>
              </div>
            </article>
          ))}
          {!open.length && (
            <div className="alert-clear">
              <span>
                <Icon name="check" size={22} />
              </span>
              <div>
                <strong>Nenhum alerta em acompanhamento</strong>
                <p>A estufa não tem condições de alerta neste momento.</p>
              </div>
            </div>
          )}
        </div>
      </section>
      <section className="panel alerts-history">
        <div className="panel-heading">
          <div>
            <h3>Histórico de alertas</h3>
            <p>
              Últimas 100 ocorrências · {closed.length} encerrada
              {closed.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        {days.map((day) => (
          <div className="alert-day" key={day.label}>
            <h4>{day.label}</h4>
            <ul>
              {day.items.map((a) => (
                <li key={a.id} className={`alert-row toned ${a.level}`}>
                  <span className="alert-icon">
                    <Icon name={levelIcon[a.level] ?? "bell"} size={18} />
                  </span>
                  <div className="alert-main">
                    <div className="alert-title">
                      <strong>{levelName[a.level] ?? a.level}</strong>
                      <span className="alert-duration">
                        Durou{" "}
                        {duration(
                          elapsedSeconds(
                            a.startedAt,
                            new Date(a.endedAt!).getTime(),
                          ),
                        )}
                      </span>
                    </div>
                    <p>{a.message}</p>
                    <small>
                      {time(a.startedAt)} –{" "}
                      {new Date(a.endedAt!).toDateString() ===
                      new Date(a.startedAt).toDateString()
                        ? time(a.endedAt)
                        : dateTime(a.endedAt!)}{" "}
                      · {endReason(a)}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!closed.length && (
          <div className="empty-state">Nenhum alerta encerrado ainda.</div>
        )}
        <p className="panel-footnote">
          Um alerta termina quando o estado do dispositivo muda. Durante uma
          falta de comunicação, a condição real da estufa é desconhecida.
        </p>
      </section>
    </>
  );
}

function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [page, setPage] = useState<Page>("overview");
  const [status, setStatus] = useState<Status | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [hours, setHours] = useState(6);
  const [metric, setMetric] = useState<"temperature" | "humidity">(
    "temperature",
  );
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [streamConnected, setStreamConnected] = useState(false);
  const busy = useRef(false);
  const rerun = useRef(false);
  const historyHours = useRef(hours);
  historyHours.current = hours;
  const notificationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((value: string) => {
    setMessage(value);
    if (notificationTimer.current) clearTimeout(notificationTimer.current);
    notificationTimer.current = setTimeout(() => setMessage(""), 7000);
  }, []);
  const refresh = useCallback(async () => {
    if (busy.current) {
      rerun.current = true;
      return;
    }
    busy.current = true;
    try {
      const [s, h, a] = await Promise.all([
        api<Status>("/status"),
        api<History>(`/history?hours=${historyHours.current}`),
        api<Alert[]>("/alerts"),
      ]);
      setStatus(s);
      setHistory(h);
      setAlerts(a);
      setLoadError("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setAuthenticated(false);
        setStatus(null);
        setHistory(null);
      } else setLoadError((error as Error).message);
    } finally {
      busy.current = false;
      if (rerun.current) {
        rerun.current = false;
        void refresh();
      }
    }
  }, []);
  useEffect(() => {
    api("/session")
      .then(() => setAuthenticated(true))
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401)
          setAuthenticated(false);
        else
          setLoadError(
            "Servidor indisponível. Recarregue a página para tentar novamente.",
          );
      });
  }, []);
  useEffect(() => {
    if (!authenticated) return;
    void refresh();
    const events = new EventSource("/api/events");
    events.onopen = () => {
      setStreamConnected(true);
      void refresh();
    };
    events.addEventListener("update", () => void refresh());
    events.addEventListener("expired", () => {
      setAuthenticated(false);
      setStatus(null);
      setHistory(null);
      events.close();
    });
    events.onerror = () => setStreamConnected(false);
    return () => {
      events.close();
      setStreamConnected(false);
    };
  }, [authenticated, refresh]);
  useEffect(() => {
    if (authenticated) void refresh();
  }, [hours, authenticated, refresh]);
  if (authenticated === null)
    return (
      <div className="loading-screen">
        <BrandLogo className="loading-logo" />
        <p role="status">{loadError || "Conectando à sua estufa…"}</p>
      </div>
    );
  if (!authenticated) return <Login onLogin={() => setAuthenticated(true)} />;
  const navigation: Array<{ id: Page; icon: IconName; name: string }> = [
    { id: "overview", icon: "grid", name: "Visão geral" },
    { id: "history", icon: "chart", name: "Histórico" },
    { id: "alerts", icon: "bell", name: "Alertas" },
    { id: "settings", icon: "settings", name: "Configurações" },
  ];
  const reading = status?.lastReading;
  const online =
    status?.connection === "online" && streamConnected && !loadError;
  const valid = online && reading?.sensorValid;
  const level = !online
    ? "offline"
    : !reading?.sensorValid
      ? "sensor-failure"
      : reading.level;
  const activeAlerts = alerts.filter((a) => !a.endedAt);
  // O dispositivo segue a última versão confirmada; sem confirmação, usa-se a desejada.
  const limits =
    status &&
    (status.configuration.applied ?? status.configuration.desired).payload;
  const summary = limits && environmentSummary(level, reading, limits);
  const chartLimits: Limit[] = !limits
    ? []
    : metric === "humidity"
      ? [
          {
            value: limits.attentionHumidity,
            label: `Atenção ${limitText(limits.attentionHumidity)}%`,
            tone: "attention",
          },
          {
            value: limits.highHumidity,
            label: `Alerta alto ${limitText(limits.highHumidity)}%`,
            tone: "high",
          },
        ]
      : [
          {
            value: limits.fanOnTemperature,
            label: `Liga ventilação ${limitText(limits.fanOnTemperature)} °C`,
            tone: "fan",
          },
          {
            value: limits.fanOffTemperature,
            label: `Desliga ${limitText(limits.fanOffTemperature)} °C`,
            tone: "fan",
          },
        ];
  const titles: Record<Page, string> = {
    overview: "Um olhar sobre sua estufa",
    history: "O que aconteceu na sua estufa",
    alerts: "Atenção ao que precisa de cuidado",
    settings: "Ajuste o cuidado com seu cultivo",
  };
  const readingsTable = (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Data e hora</th>
            <th>Temperatura</th>
            <th>Umidade</th>
            <th>Relé</th>
            <th>Condição</th>
          </tr>
        </thead>
        <tbody>
          {history?.recent.map((r) => (
            <tr key={r.id}>
              <td>{dateTime(r.measuredAt)}</td>
              <td>{number(r.temperature)} °C</td>
              <td>{number(r.humidity)} %</td>
              <td>{r.fanOn ? "Acionado" : "Desacionado"}</td>
              <td>
                <Badge level={r.level} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!history?.recent.length && (
        <div className="empty-state">Nenhuma medição neste período.</div>
      )}
    </div>
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="workspace">
          <span className="workspace-icon">
            <Icon name="leaf" size={18} />
          </span>
          <div>
            Minha estufa<small>AMBIENTE MONITORADO</small>
          </div>
          <span className="workspace-dot" />
        </div>
        <span className="nav-label">ACOMPANHAMENTO</span>
        <nav>
          {navigation.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "active" : ""}
              onClick={() => setPage(item.id)}
              aria-current={page === item.id ? "page" : undefined}
            >
              <Icon name={item.icon} size={20} />
              {item.name}
              {item.id === "alerts" && activeAlerts.length > 0 && (
                <span className="nav-count">{activeAlerts.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="local-control">
            <Icon name="signal" size={20} />
            <strong>Automação no dispositivo</strong>
            <p>
              O controle local deverá continuar mesmo sem conexão com o
              servidor.
            </p>
          </div>
          <button
            className="logout"
            onClick={async () => {
              try {
                await api("/logout", { method: "POST" });
                setAuthenticated(false);
                setStatus(null);
                setHistory(null);
              } catch (error) {
                notify((error as Error).message);
              }
            }}
          >
            <span className="avatar">R</span>
            <span>
              Responsável<small>Sair da conta</small>
            </span>
            <Icon name="logout" size={18} />
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <span className="breadcrumb">Monitoramento</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{navigation.find((n) => n.id === page)?.name}</strong>
          </div>
          <div className="topbar-status">
            <span
              className={`live-status ${streamConnected ? "" : "disconnected"}`}
            >
              <i />
              {streamConnected
                ? "Atualização ao vivo"
                : "Reconectando ao servidor"}
            </span>
          </div>
        </header>
        <main>
          <div className="page-intro">
            <div>
              <span className="eyebrow">AGROGUARD</span>
              <h1>{titles[page]}</h1>
            </div>
            <span className="date-label">
              {new Date().toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "long",
                year: "numeric",
              })}
            </span>
          </div>
          {loadError && (
            <div className="error-message" role="alert">
              {loadError}{" "}
              <button className="text-button" onClick={() => void refresh()}>
                Tentar novamente
              </button>
            </div>
          )}
          {message && (
            <div className="toast" role="status">
              {message}
              <button aria-label="Fechar aviso" onClick={() => setMessage("")}>
                ×
              </button>
            </div>
          )}
          {!status ? (
            <div className="panel empty-state">
              Carregando informações da estufa…
            </div>
          ) : (
            <>
              {(page === "overview" || page === "history") && (
                <>
                  {page === "overview" && summary && limits && (
                    <>
                      <section
                        className={`environment-strip toned ${level}${summary.progress ? " rising" : ""}`}
                        aria-live="polite"
                      >
                        <span className="environment-icon">
                          <Icon
                            name={
                              summary.progress
                                ? "clock"
                                : (levelIcon[level] ?? "bell")
                            }
                            size={24}
                          />
                        </span>
                        <div className="environment-text">
                          <strong>{summary.title}</strong>
                          <p>{summary.text}</p>
                          {summary.progress && (
                            <div className="countdown">
                              <div
                                className="countdown-track"
                                role="progressbar"
                                aria-label="Tempo até o estado de atenção"
                                aria-valuemin={0}
                                aria-valuemax={summary.progress.max}
                                aria-valuenow={summary.progress.value}
                              >
                                <span
                                  style={{
                                    width: `${Math.min(100, (summary.progress.value / summary.progress.max) * 100)}%`,
                                  }}
                                />
                              </div>
                              <small>
                                {duration(summary.progress.value)} de{" "}
                                {duration(summary.progress.max)} para atenção
                              </small>
                            </div>
                          )}
                        </div>
                        <Badge level={level} />
                      </section>
                      <div className="metric-grid">
                        <article className="metric-card">
                          <div className="metric-top">
                            <span>Temperatura do ar</span>
                            <span className="metric-icon warm">
                              <Icon name="thermometer" />
                            </span>
                          </div>
                          <div className="metric-value">
                            {number(valid ? reading?.temperature : null)}
                            <span>°C</span>
                          </div>
                          <TemperatureScale
                            value={valid ? (reading?.temperature ?? null) : null}
                            limits={limits}
                          />
                          <div className="metric-footer">
                            {valid
                              ? `Ventilação liga em ${limitText(limits.fanOnTemperature)} °C e desliga em ${limitText(limits.fanOffTemperature)} °C, se a umidade também estiver baixa`
                              : "Sem leitura atual válida"}
                          </div>
                        </article>
                        <article className="metric-card">
                          <div className="metric-top">
                            <span>Umidade relativa</span>
                            <span className="metric-icon teal">
                              <Icon name="drop" />
                            </span>
                          </div>
                          <div className="metric-value">
                            {number(valid ? reading?.humidity : null)}
                            <span>%</span>
                          </div>
                          <HumidityScale
                            value={valid ? (reading?.humidity ?? null) : null}
                            limits={limits}
                          />
                          <div className="metric-footer">
                            {valid
                              ? `Atenção após ${duration(limits.attentionSeconds)} acima de ${limitText(limits.attentionHumidity)}% · alerta alto após ${duration(limits.highSeconds)} acima de ${limitText(limits.highHumidity)}%`
                              : "Sem leitura atual válida"}
                          </div>
                        </article>
                        <div className="metric-side">
                          <article className="metric-card compact">
                            <span
                              className={`metric-icon green ${online && reading?.fanOn ? "spinning" : ""}`}
                            >
                              <Icon name="fan" />
                            </span>
                            <div>
                              <span className="metric-label">Ventilação</span>
                              <strong>
                                {!online
                                  ? "Sem dados"
                                  : reading?.fanOn
                                    ? "Acionada"
                                    : "Desligada"}
                              </strong>
                              <small>
                                {online
                                  ? `Relé informado pelo dispositivo · liga em ${limitText(limits.fanOnTemperature)} °C ou ${limitText(limits.fanOnHumidity)}%`
                                  : "Aguardando comunicação do dispositivo"}
                              </small>
                            </div>
                          </article>
                          <article
                            className={`metric-card compact ${online ? "" : "is-offline"}`}
                          >
                            <span className="metric-icon neutral">
                              <Icon name={online ? "signal" : "signalOff"} />
                            </span>
                            <div>
                              <span className="metric-label">
                                Conexão do dispositivo
                              </span>
                              <strong>{online ? "Online" : "Offline"}</strong>
                              <small>
                                Última leitura: {time(reading?.receivedAt)}
                              </small>
                            </div>
                          </article>
                        </div>
                      </div>
                    </>
                  )}
                  <div className="content-grid">
                    <section className="panel chart-panel">
                      <div className="panel-heading">
                        <div>
                          <h3>O ambiente ao longo do tempo</h3>
                          <p>
                            Médias por intervalo · {history?.totals._count || 0}{" "}
                            leituras válidas no período
                          </p>
                        </div>
                        <label className="sr-only" htmlFor="period">
                          Período do histórico
                        </label>
                        <select
                          id="period"
                          value={hours}
                          onChange={(e) => setHours(Number(e.target.value))}
                        >
                          <option value="1">Última hora</option>
                          <option value="6">Últimas 6 horas</option>
                          <option value="24">Últimas 24 horas</option>
                          <option value="168">Últimos 7 dias</option>
                        </select>
                      </div>
                      <div className="chart-tabs">
                        <button
                          className={
                            metric === "temperature" ? "selected warm-text" : ""
                          }
                          onClick={() => setMetric("temperature")}
                        >
                          <i className="warm-dot" />
                          Temperatura
                        </button>
                        <button
                          className={
                            metric === "humidity" ? "selected teal-text" : ""
                          }
                          onClick={() => setMetric("humidity")}
                        >
                          <i className="teal-dot" />
                          Umidade
                        </button>
                        <span>{metric === "temperature" ? "°C" : "% UR"}</span>
                      </div>
                      <Chart
                        points={history?.points || []}
                        metric={metric}
                        limits={chartLimits}
                        bucketSeconds={history?.bucketSeconds ?? 60}
                      />
                      <div className="chart-summary">
                        <span>
                          Mínima{" "}
                          <strong>
                            {number(history?.totals._min[metric])}
                            {metric === "temperature" ? " °C" : "%"}
                          </strong>
                        </span>
                        <span>
                          Média{" "}
                          <strong>
                            {number(history?.totals._avg[metric])}
                            {metric === "temperature" ? " °C" : "%"}
                          </strong>
                        </span>
                        <span>
                          Máxima{" "}
                          <strong>
                            {number(history?.totals._max[metric])}
                            {metric === "temperature" ? " °C" : "%"}
                          </strong>
                        </span>
                      </div>
                    </section>
                    <section className="panel events-panel">
                      <div className="panel-heading">
                        <div>
                          <h3>Últimos alertas</h3>
                          <p>Ocorrências do monitoramento</p>
                        </div>
                        <Icon name="bell" size={20} />
                      </div>
                      <div className="event-list">
                        {alerts.slice(0, 3).map((a) => (
                          <div className="event-item" key={a.id}>
                            <span className={`event-dot ${a.level}`} />
                            <div>
                              <strong>{levelName[a.level]}</strong>
                              <p>{a.message}</p>
                              <small>
                                {dateTime(a.startedAt)} ·{" "}
                                {a.endedAt ? "Encerrado" : "Em acompanhamento"}
                              </small>
                            </div>
                          </div>
                        ))}
                        {!alerts.length && (
                          <div className="empty-events">
                            <span>
                              <Icon name="check" size={25} />
                            </span>
                            <strong>Tudo tranquilo por aqui</strong>
                            <p>
                              Os alertas aparecerão quando uma condição exigir
                              atenção.
                            </p>
                          </div>
                        )}
                      </div>
                      <button
                        className="panel-link"
                        onClick={() => setPage("alerts")}
                      >
                        Ver todos os alertas
                        <Icon name="arrow" size={17} />
                      </button>
                    </section>
                  </div>
                  {page === "history" && (
                    <section className="panel readings-panel">
                      <div className="panel-heading">
                        <div>
                          <h3>Leituras recebidas</h3>
                          <p>
                            As 30 medições mais recentes do período selecionado
                          </p>
                        </div>
                      </div>
                      {readingsTable}
                    </section>
                  )}
                </>
              )}
              {page === "alerts" && <AlertsPage alerts={alerts} />}
              {page === "settings" && (
                <SettingsPage
                  key={status.configuration.desired.version}
                  status={status}
                  refresh={refresh}
                  notify={notify}
                />
              )}
              <footer>
                <span>
                  <img src={brandIcon} alt="" width={20} height={20} />
                  AgroGuard · Monitoramento que
                  cuida
                </span>
                <span>Projeto acadêmico de IoT · Dispositivo físico</span>
              </footer>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
