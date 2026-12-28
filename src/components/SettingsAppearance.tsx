import React from 'react';
import {
  AppearancePreferences,
  PageDimmingLevel,
  AppTextScale,
} from '../utils/appearanceUtils';

interface SettingsAppearanceProps {
  preferences: AppearancePreferences;
  onUpdatePreference: <K extends keyof AppearancePreferences>(
    key: K,
    value: AppearancePreferences[K]
  ) => void;
}

export const SettingsAppearance: React.FC<SettingsAppearanceProps> = ({
  preferences,
  onUpdatePreference,
}) => {
  return (
    <div className="settings-appearance-view">
      <h1>Appearance</h1>

      {/* 1. Application Theme */}
      <section className="setting-group">
        <h3>Application Theme</h3>
        <p className="dimmed">
          Controls application chrome (toolbar, sidebars, settings, and dialogs).
          <strong> PDF document page content is never inverted by default</strong> to preserve figures, illustrations, and color-coded materials.
        </p>

        <div className="radio-group">
          <label className={`radio-row ${preferences.theme === 'system' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="theme"
              value="system"
              checked={preferences.theme === 'system'}
              onChange={() => onUpdatePreference('theme', 'system')}
            />
            <span />
            <div>
              <b>System default</b>
              <small>Automatically match your operating system theme (Light or Dark).</small>
            </div>
          </label>

          <label className={`radio-row ${preferences.theme === 'light' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="theme"
              value="light"
              checked={preferences.theme === 'light'}
              onChange={() => onUpdatePreference('theme', 'light')}
            />
            <span />
            <div>
              <b>Light chrome</b>
              <small>Clean high-contrast light background for daytime reading.</small>
            </div>
          </label>

          <label className={`radio-row ${preferences.theme === 'dark' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="theme"
              value="dark"
              checked={preferences.theme === 'dark'}
              onChange={() => onUpdatePreference('theme', 'dark')}
            />
            <span />
            <div>
              <b>Dark chrome</b>
              <small>Sleek low-glare dark application background for night reading.</small>
            </div>
          </label>
        </div>
      </section>

      {/* 2. Page Dimming Level */}
      <section className="setting-group">
        <h3>Document Page Dimming</h3>
        <p className="dimmed">
          Overlays a transparent darkening filter over the reading canvas to reduce glare while preserving exact document colors and figures.
        </p>

        <div className="dimming-presets">
          {(['0%', '20%', '40%', '60%'] as PageDimmingLevel[]).map((level) => (
            <button
              key={level}
              type="button"
              className={`pill-btn ${preferences.pageDimming === level ? 'active' : ''}`}
              onClick={() => onUpdatePreference('pageDimming', level)}
            >
              {level === '0%' ? 'Off (0%)' : level}
            </button>
          ))}
        </div>
      </section>

      {/* 3. Independent Application Text Size */}
      <section className="setting-group">
        <h3>Application Text Size</h3>
        <p className="dimmed">
          Scale application interface and chrome text size independently of document PDF zoom scale.
        </p>

        <div className="text-scale-presets">
          {(['80%', '100%', '120%', '150%'] as AppTextScale[]).map((scale) => (
            <button
              key={scale}
              type="button"
              className={`pill-btn ${preferences.appTextScale === scale ? 'active' : ''}`}
              onClick={() => onUpdatePreference('appTextScale', scale)}
            >
              {scale === '100%' ? '100% (Default)' : scale}
            </button>
          ))}
        </div>
      </section>

      {/* 4. Reduced Motion Support */}
      <section className="setting-group">
        <h3>Reduced motion</h3>
        <p className="dimmed">
          Respects OS <code>prefers-reduced-motion</code> or allows manually disabling UI animations and transitions.
        </p>

        <div className="radio-group">
          <label className={`radio-row ${preferences.reducedMotion === 'system' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="reducedMotion"
              value="system"
              checked={preferences.reducedMotion === 'system'}
              onChange={() => onUpdatePreference('reducedMotion', 'system')}
            />
            <span />
            <div>
              <b>System default</b>
              <small>Follow operating system accessibility animation settings.</small>
            </div>
          </label>

          <label className={`radio-row ${preferences.reducedMotion === 'enabled' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="reducedMotion"
              value="enabled"
              checked={preferences.reducedMotion === 'enabled'}
              onChange={() => onUpdatePreference('reducedMotion', 'enabled')}
            />
            <span />
            <div>
              <b>Always reduce motion</b>
              <small>Disable smooth UI transitions, slide animations, and pane motion across the reader.</small>
            </div>
          </label>

          <label className={`radio-row ${preferences.reducedMotion === 'disabled' ? 'selected' : ''}`}>
            <input
              type="radio"
              name="reducedMotion"
              value="disabled"
              checked={preferences.reducedMotion === 'disabled'}
              onChange={() => onUpdatePreference('reducedMotion', 'disabled')}
            />
            <span />
            <div>
              <b>Enable UI transitions</b>
              <small>Allow subtle UI animations for pane resizing and modal opening.</small>
            </div>
          </label>
        </div>
      </section>
    </div>
  );
};
