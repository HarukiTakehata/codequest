import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CircleAlert, LockKeyhole, RefreshCw, Save, Send } from "lucide-react";
import { useI18n } from "@codequest/i18n";
import {
  api, errorMessage, type AdminSettings, type SettingsField, type SettingsPatch,
} from "../api";
import { useAsyncData } from "../hooks/useAsyncData";
import { Badge, Button, ErrorState, LoadingState, PageHeader } from "../components/ui";

interface SettingsDraft extends AdminSettings { smtp_password: string }
const SECRET_FIELDS = { smtp_password: "SMTP_PASS" } as const satisfies Partial<Record<SettingsField, string>>;

export function getInsecureSecretEnv(field: keyof typeof SECRET_FIELDS, value: string, lock: string | null, secretSet: boolean) {
  return !lock && (value.length > 0 || secretSet) ? SECRET_FIELDS[field] : null;
}

const EMPTY_FORM: SettingsDraft = {
  instance_name: "CodeQuest", registration_enabled: false, maintenance_mode: false,
  download_link_ttl_hours: 24, editor_url: "/editor/", learner_url: "",
  smtp_host: "", smtp_port: 587, smtp_secure: "starttls", smtp_user: "", smtp_password: "", smtp_from: "",
};

export function SettingsPage({ adminEmail, onUpdated }: { adminEmail: string | null; onUpdated: () => void }) {
  const { t } = useI18n();
  const loaded = useAsyncData(() => api.settings(), []);
  const [draft, setDraft] = useState<SettingsDraft>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [mailNotice, setMailNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (loaded.data) setDraft({ ...loaded.data.settings, smtp_password: "" });
  }, [loaded.data]);

  const setField = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setNotice(null);
  };
  const dirty = Boolean(loaded.data) && (
    draft.smtp_password.length > 0
    || JSON.stringify({ ...draft, smtp_password: "" }) !== JSON.stringify(loaded.data!.settings)
  );

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!loaded.data || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const { smtp_password, ...values } = draft;
      const patch = Object.fromEntries(Object.entries({
        ...values, ...(smtp_password ? { smtp_password } : {}),
      }).filter(([key]) => !loaded.data!.locks[key as SettingsField])) as SettingsPatch;
      const result = await api.saveSettings(patch);
      loaded.updateData(() => result);
      setDraft({ ...result.settings, smtp_password: "" });
      setNotice({ tone: "success", message: t("settings.saved") });
      onUpdated();
    } catch (error) {
      setNotice({ tone: "error", message: t("settings.saveFailed", { message: errorMessage(error, t) }) });
    } finally { setSaving(false); }
  };

  const testMail = async () => {
    if (testing) return;
    setTesting(true);
    setMailNotice(null);
    try {
      await api.testMail();
      setMailNotice({ tone: "success", message: t("settings.tested") });
    } catch (error) {
      setMailNotice({ tone: "error", message: t("settings.testFailed", { message: errorMessage(error, t) }) });
    } finally { setTesting(false); }
  };

  if (loaded.loading) return <LoadingState label={t("settings.loading")} />;
  if (loaded.error) return <ErrorState error={loaded.error} onRetry={loaded.reload} title={t("settings.loadFailed")} />;
  if (!loaded.data) return null;
  const locks = loaded.data.locks;
  const smtpPasswordEnvWarning = getInsecureSecretEnv(
    "smtp_password", draft.smtp_password, locks.smtp_password, loaded.data.secrets.smtpPasswordSet,
  );

  return (
    <div className="page-stack">
      <PageHeader eyebrow={t("settings.eyebrow")} title={t("settings.title")} description={t("settings.description")}
        actions={<Button variant="outline" size="small" onClick={loaded.reload} disabled={loaded.loading}><RefreshCw size={15} />{t("settings.refresh")}</Button>} />
      <form className="page-stack settings-form" onSubmit={save}>
        <SettingsSection title={t("settings.site")}>
          <TextField id="settings-instance-name" label={t("settings.instanceName")} value={draft.instance_name}
            lock={locks.instance_name} onChange={(value) => setField("instance_name", value)} maxLength={120} />
          <ToggleField id="settings-registration" label={t("settings.registration")} checked={draft.registration_enabled}
            lock={locks.registration_enabled} onChange={(value) => setField("registration_enabled", value)} />
          <ToggleField id="settings-maintenance" label={t("settings.maintenance")} checked={draft.maintenance_mode}
            lock={locks.maintenance_mode} onChange={(value) => setField("maintenance_mode", value)} hint={t("settings.maintenanceHint")} />
        </SettingsSection>
        <SettingsSection title={t("settings.links")}>
          <TextField id="settings-editor-url" label={t("settings.editorUrl")} value={draft.editor_url}
            lock={locks.editor_url} onChange={(value) => setField("editor_url", value)} maxLength={500} hint={t("settings.linkHint")} />
          <TextField id="settings-learner-url" label={t("settings.learnerUrl")} value={draft.learner_url}
            lock={locks.learner_url} onChange={(value) => setField("learner_url", value)} maxLength={500} hint={t("settings.linkHint")} />
          <TextField id="settings-download-ttl" label={t("settings.downloadTtl")} value={draft.download_link_ttl_hours}
            lock={locks.download_link_ttl_hours} onChange={(value) => setField("download_link_ttl_hours", Number(value))}
            type="number" min={1} max={8760} hint={t("settings.downloadTtlHint")} />
        </SettingsSection>
        <SettingsSection title={t("settings.mail")}>
          <div className="settings-grid">
            <TextField id="settings-smtp-host" label={t("settings.smtpHost")} value={draft.smtp_host}
              lock={locks.smtp_host} onChange={(value) => setField("smtp_host", value)} maxLength={253} />
            <TextField id="settings-smtp-port" label={t("settings.smtpPort")} value={draft.smtp_port}
              lock={locks.smtp_port} onChange={(value) => setField("smtp_port", Number(value))} type="number" min={1} max={65535} />
            <SelectField id="settings-smtp-secure" label={t("settings.smtpSecure")} value={draft.smtp_secure}
              lock={locks.smtp_secure} onChange={(value) => setField("smtp_secure", value)}
              options={[
                { value: "starttls", label: t("settings.secure.starttls") },
                { value: "tls", label: t("settings.secure.tls") },
                { value: "none", label: t("settings.secure.none") },
              ]} />
            <TextField id="settings-smtp-user" label={t("settings.smtpUser")} value={draft.smtp_user}
              lock={locks.smtp_user} onChange={(value) => setField("smtp_user", value)} maxLength={200} autoComplete="off" />
            <TextField id="settings-smtp-password" label={t("settings.smtpPassword")} value={draft.smtp_password}
              lock={locks.smtp_password} onChange={(value) => setField("smtp_password", value)} type="password"
              maxLength={300} autoComplete="new-password" placeholder={t("settings.passwordPlaceholder")} hint={t("settings.passwordHint")}
              warning={smtpPasswordEnvWarning ? t("settings.secretWarning", { name: smtpPasswordEnvWarning }) : undefined}
              status={<Badge tone={loaded.data.secrets.smtpPasswordSet ? "success" : "neutral"}>
                {t(loaded.data.secrets.smtpPasswordSet ? "settings.passwordSet" : "settings.passwordUnset")}
              </Badge>} />
            <TextField id="settings-smtp-from" label={t("settings.smtpFrom")} value={draft.smtp_from}
              lock={locks.smtp_from} onChange={(value) => setField("smtp_from", value)} maxLength={254} autoComplete="off" />
          </div>
          <div className="settings-mail-actions">
            <div><strong>{t("settings.testMail")}</strong><p>{t("settings.testMailHint", { email: adminEmail ?? t("profile.noEmail") })}</p></div>
            <Button variant="outline" onClick={() => void testMail()} loading={testing}><Send size={15} />{t(testing ? "settings.testing" : "settings.testMail")}</Button>
          </div>
          {mailNotice && <Notice value={mailNotice} />}
        </SettingsSection>
        <div className="settings-save-bar">
          <div>{notice && <Notice value={notice} />}</div>
          <Button type="submit" loading={saving} disabled={!dirty}><Save size={16} />{t(saving ? "settings.saving" : "settings.save")}</Button>
        </div>
      </form>
    </div>
  );
}

function Notice({ value }: { value: { tone: "success" | "error"; message: string } }) {
  return <p className={`form-message settings-notice ${value.tone === "error" ? "error" : "settings-success"}`}
    role={value.tone === "error" ? "alert" : "status"}>
    {value.tone === "error" && <CircleAlert size={15} aria-hidden="true" />}{value.message}
  </p>;
}

function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel settings-section"><div className="panel-heading"><h2>{title}</h2></div><div className="settings-section-body">{children}</div></section>;
}

function FieldFrame({ id, label, lock, hint, status, warning, children }: {
  id: string; label: string; lock: string | null; hint?: string; status?: ReactNode; warning?: string; children: ReactNode;
}) {
  const { t } = useI18n();
  return <div className="settings-field">
    <div className="settings-label-row"><label htmlFor={id}>{label}</label>{status}</div>
    {lock && <Badge tone="warning"><LockKeyhole size={12} />{t("settings.envLocked", { name: lock })}</Badge>}
    {children}
    {warning && <p id={`${id}-secret-warning`} className="settings-secret-warning" role="note">
      <CircleAlert size={14} aria-hidden="true" />{warning}
    </p>}
    {hint && <p className="field-hint">{hint}</p>}
  </div>;
}

function TextField({ id, label, value, lock, onChange, hint, status, warning, ...input }: {
  id: string; label: string; value: string | number; lock: string | null; onChange: (value: string) => void;
  hint?: string; status?: ReactNode; warning?: string; type?: "text" | "password" | "number"; min?: number; max?: number;
  maxLength?: number; autoComplete?: string; placeholder?: string;
}) {
  return <FieldFrame id={id} label={label} lock={lock} hint={hint} status={status} warning={warning}>
    <input {...input} id={id} className="field" value={value} disabled={Boolean(lock)}
      aria-describedby={warning ? `${id}-secret-warning` : undefined} onChange={(event) => onChange(event.target.value)} />
  </FieldFrame>;
}

function SelectField({ id, label, value, lock, onChange, options }: {
  id: string; label: string; value: AdminSettings["smtp_secure"]; lock: string | null;
  onChange: (value: AdminSettings["smtp_secure"]) => void; options: Array<{ value: AdminSettings["smtp_secure"]; label: string }>;
}) {
  return <FieldFrame id={id} label={label} lock={lock}>
    <select id={id} className="field" value={value} disabled={Boolean(lock)} onChange={(event) => onChange(event.target.value as AdminSettings["smtp_secure"])}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </FieldFrame>;
}

function ToggleField({ id, label, checked, lock, onChange, hint }: {
  id: string; label: string; checked: boolean; lock: string | null; onChange: (value: boolean) => void; hint?: string;
}) {
  return <FieldFrame id={id} label={label} lock={lock} hint={hint}>
    <label className="settings-toggle"><input id={id} type="checkbox" checked={checked} disabled={Boolean(lock)}
      onChange={(event) => onChange(event.target.checked)} /><span>{checked ? "ON" : "OFF"}</span></label>
  </FieldFrame>;
}
