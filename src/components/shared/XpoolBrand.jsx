import React from 'react';
import xSymbolAsset from '../../assets/xpool_x_symbol.png';

/**
 * Centralized Xpool Admin Brand Lockup: [Official X Symbol] + [lowercase pool]
 */
const XpoolBrand = ({
  variant = 'header',
  surface = 'light',
  symbolOnly = false,
  iconSize = 24,
  textClassName = '',
  suffix = null,
  className = '',
}) => {
  const isDark = surface === 'dark';
  const showWordmark = !symbolOnly && variant !== 'icon';
  const computedTextSize = Math.round(iconSize * 1.25);
  const computedGap = Math.max(1, Math.round(iconSize * 0.065));

  return (
    <span
      className={`inline-flex items-baseline select-none shrink-0 ${className}`.trim()}
      style={{ gap: `${computedGap}px`, lineHeight: 1 }}
      aria-label={suffix ? `Xpool ${suffix}` : 'Xpool'}
    >
      <img
        src={xSymbolAsset}
        alt={showWordmark ? '' : 'Xpool'}
        aria-hidden={showWordmark}
        draggable={false}
        className="block w-auto object-contain shrink-0 pointer-events-none select-none"
        style={{ height: `${iconSize}px`, aspectRatio: '512 / 397' }}
      />
      {showWordmark && (
        <span
          className={`inline-block font-extrabold lowercase tracking-[-0.04em] leading-none ${
            isDark ? 'text-white' : 'text-slate-900'
          } ${textClassName}`.trim()}
          style={{
            fontFamily: "'Inter', 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
            ...(textClassName ? {} : { fontSize: `${computedTextSize}px` }),
          }}
        >
          pool
          {suffix ? (
            <span
              className={`normal-case ml-1 font-extrabold text-[0.84em] tracking-[-0.02em] ${
                isDark ? 'text-amber-300' : 'text-slate-800'
              }`}
            >
              {suffix}
            </span>
          ) : null}
        </span>
      )}
    </span>
  );
};

export default React.memo(XpoolBrand);
