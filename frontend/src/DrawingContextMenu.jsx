import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronRight, Clock, Copy, CopyPlus, EyeOff, Layers, LayoutGrid, Lock, Settings2, Trash2} from 'lucide-react';
import {api} from './api';

let cachedTemplates = null;
export function setCachedDrawingTemplates(list) {
  if (Array.isArray(list)) cachedTemplates = list;
}

export default function DrawingContextMenu({chart, point, onClose, openSettings}) {
  const ref = useRef(null);
  const subRef = useRef(null);
  const triggerRefs = useRef({});
  const closeTimer = useRef(null);
  const [section, setSection] = useState('');
  const [templates, setTemplates] = useState(() => cachedTemplates);
  const [error, setError] = useState('');
  const drawing = chart.drawings.all().find(item => item.id === point.id);

  const cancelCloseTimer = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const openSubmenu = useCallback(name => {
    cancelCloseTimer();
    setError('');
    setSection(name);
  }, [cancelCloseTimer]);

  const scheduleCloseSubmenu = useCallback(() => {
    cancelCloseTimer();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setSection('');
    }, 130);
  }, [cancelCloseTimer]);

  useEffect(() => cancelCloseTimer, [cancelCloseTimer]);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    menu.style.left = Math.max(8, Math.min(point.x, innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(point.y, innerHeight - menu.offsetHeight - 8)) + 'px';
    menu.querySelector('button')?.focus();
  }, [point]);

  useLayoutEffect(() => {
    const sub = subRef.current;
    const menu = ref.current;
    const trigger = triggerRefs.current[section];
    if (!section || !sub || !menu || !trigger) return;
    const mainRect = menu.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    const subWidth = sub.offsetWidth;
    const subHeight = sub.offsetHeight;
    const rightSpace = innerWidth - mainRect.right - 8;
    const left = rightSpace >= subWidth + 4
      ? mainRect.right + 4
      : Math.max(8, mainRect.left - subWidth - 4);
    const top = Math.max(8, Math.min(triggerRect.top - 6, innerHeight - subHeight - 8));
    sub.style.left = left + 'px';
    sub.style.top = top + 'px';
  }, [section, templates, error]);

  useEffect(() => {
    const dismiss = event => {
      if (!ref.current?.contains(event.target) && !subRef.current?.contains(event.target)) onClose();
    };
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (section) {
        const trigger = triggerRefs.current[section];
        setSection('');
        trigger?.focus();
      } else {
        onClose();
      }
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose, section]);

  // Pre-fetch saved templates immediately when the menu opens so hovering Templates is instant.
  useEffect(() => {
    const controller = new AbortController();
    api('/backtesting/drawing-templates', {signal: controller.signal})
      .then(list => {
        cachedTemplates = list;
        setTemplates(list);
      })
      .catch(failure => {
        if (!controller.signal.aborted && !cachedTemplates) setError(failure.message);
      });
    return () => controller.abort();
  }, []);

  if (!drawing) return null;
  const {id, type} = drawing;
  const run = action => () => { action(); onClose(); };
  const settings = (tab, template) => run(() => openSettings(id, tab, template));
  const update = patch => run(() => chart.drawings.update(id, patch));
  const appearance = value => update({style: {...drawing.style, ...value.style}, text: value.text});
  const row = (label, Icon, action, hint) => (
    <button type="button" role="menuitem" key={label} onPointerEnter={scheduleCloseSubmenu} onClick={action}>
      <span className="bt-object-menu-icon">{Icon && <Icon size={15}/>}</span><span>{label}</span>{hint}
    </button>
  );
  const sub = (label, Icon) => (
    <button
      type="button"
      role="menuitem"
      key={label}
      ref={el => { triggerRefs.current[label] = el; }}
      className={section === label ? 'is-open' : undefined}
      aria-haspopup="menu"
      aria-expanded={section === label}
      onPointerEnter={() => openSubmenu(label)}
      onClick={() => openSubmenu(label)}
      onKeyDown={event => {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          openSubmenu(label);
          requestAnimationFrame(() => subRef.current?.querySelector('button')?.focus());
        }
      }}
    >
      <span className="bt-object-menu-icon">{Icon && <Icon size={15}/>}</span>
      <span>{label}</span>
      <ChevronRight size={14}/>
    </button>
  );
  const subRow = (label, action, key = label) => (
    <button type="button" role="menuitem" key={key} onClick={action}>
      <span>{label}</span>
    </button>
  );
  const shortcut = key => <kbd>{key}</kbd>;
  const defaults = chart.drawings.toolDefaults()[type];
  const typeTemplates = templates?.filter(item => item.type === type) || [];

  function handleMenuKeys(container, isSubmenu) {
    return event => {
      const rows = [...(container.current?.querySelectorAll('button') || [])];
      const index = rows.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        rows[(index + rows.length + (event.key === 'ArrowDown' ? 1 : -1)) % rows.length]?.focus();
      } else if (event.key === 'ArrowLeft' && isSubmenu) {
        event.preventDefault();
        const trigger = triggerRefs.current[section];
        setSection('');
        trigger?.focus();
      }
    };
  }

  return createPortal(<>
    <div
      className="bt-object-menu"
      role="menu"
      aria-label="Drawing actions"
      ref={ref}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={handleMenuKeys(ref, false)}
    >
      {row('Settings', Settings2, settings('Text'))}
      {sub('Templates', LayoutGrid)}
      {row('Copy', Copy, run(() => chart.drawings.copyToClipboard([id])), shortcut('⌘C'))}
      {row('Clone', CopyPlus, run(() => chart.drawings.duplicate([id])), shortcut('⌘D'))}
      {sub('Visual order', Layers)}
      {sub('Visibility on intervals', Clock)}
      <hr role="separator"/>
      {row('Delete', Trash2, run(() => chart.drawings.removeMany([id])), shortcut('Delete'))}
      {row('Hide', EyeOff, update({visible: false}))}
      {row(drawing.locked ? 'Unlock' : 'Lock', Lock, update({locked: !drawing.locked}))}
    </div>
    {section && (
      <div
        className="bt-object-menu bt-object-submenu"
        role="menu"
        aria-label={section}
        ref={subRef}
        onPointerEnter={cancelCloseTimer}
        onContextMenu={event => event.preventDefault()}
        onKeyDown={handleMenuKeys(subRef, true)}
      >
        {section === 'Templates' && <>
          {subRow('Save as…', settings('Text', 'save'))}
          {defaults && subRow('Apply tool default', appearance(defaults))}
          {typeTemplates.length > 0 && <hr role="separator"/>}
          {typeTemplates.map(item => subRow(item.name, appearance(item), item.id))}
          {templates === null && !error && <p role="status">Loading templates…</p>}
          {error && <p role="alert">{error}</p>}
        </>}
        {section === 'Visual order' && <>
          {subRow('Bring to front', run(() => chart.drawings.bringToFront(id)))}
          {subRow('Send to back', run(() => chart.drawings.sendToBack(id)))}
        </>}
        {section === 'Visibility on intervals' && <>
          {subRow('Show on all intervals', update({showOn: undefined}))}
          {subRow('Choose intervals…', settings('Visibility'))}
        </>}
      </div>
    )}
  </>, document.body);
}
