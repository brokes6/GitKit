import type { ReactNode } from "react";

export function SettingsHeader({ title, description, action }: {
  title: string; description?: string; action?: ReactNode;
}) {
  return <header className="gk-settings-page-header">
    <div className="gk-settings-heading-group">
      <h2 className="gk-heading gk-settings-heading">{title}</h2>
      {description && <p className="gk-settings-description">{description}</p>}
    </div>
    {action}
  </header>;
}

export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return <section className="gk-settings-group">
    <h3>{title}</h3><div className="gk-settings-sheet">{children}</div>
  </section>;
}

export function SettingsRow({ label, description, children }: {
  label: string; description?: ReactNode; children: ReactNode;
}) {
  return <div className="gk-setting-row">
    <div className="gk-setting-copy"><strong>{label}</strong>{description && <p>{description}</p>}</div>
    {children}
  </div>;
}
