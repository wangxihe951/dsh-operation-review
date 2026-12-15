/* dsh-operation-review — Mistake Book, a settings section.
 *
 * One focus. No sidebar panel, no floating widget, no radar chart: the whole
 * plugin is the mistake book, and the book lives in the Settings sidebar.
 */
window.__ModuleLoader__.load({
  id: 'dsh-operation-review',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;

    const ROUTE_PATH = '/api/dsh-operation-review/mistakes';

    /* ---------------------------------------------------------------- locale */
    const I18N = {
      zh: {
        title: '错题本',
        section: '错题本',
        subtitle: 'AI 在执行命令时犯下的判断错误，以极短的形式进入下一次思考。',
        refresh: '刷新',
        loading: '读取中…',
        empty: '还没有错题。',
        emptyHint: '审计发现判断错误后，会在下一次审计时记录到这里。',
        readFail: '读取失败',
        retry: '重试',
        scene: '题目',
        cause: '出错原因',
        fix: '解决方法',
        when: '时间',
        machine: '机器',
        env: '环境',
        mistake: '错在哪',
        lesson: '教训',
        times: '×{n}',
        inject: '注入内容',
        noneInject: '无（错题本为空时不注入）',
        store: '存储位置',
        total: '{n} 条'
      },
      en: {
        title: 'Mistake Book',
        section: 'Mistake Book',
        subtitle: 'Judgement errors the assistant made while carrying out your commands, fed back into the next thinking step in the shortest possible form.',
        refresh: 'Refresh',
        loading: 'Loading…',
        empty: 'No mistakes yet.',
        emptyHint: 'When the audit finds a judgement error, it will be recorded here.',
        readFail: 'Failed to read',
        retry: 'Retry',
        scene: 'Situation',
        cause: 'Cause',
        fix: 'Fix',
        when: 'When',
        machine: 'Machine',
        env: 'Environment',
        mistake: 'What went wrong',
        lesson: 'Lesson',
        times: '×{n}',
        inject: 'Injected',
        noneInject: 'none (nothing is injected while the book is empty)',
        store: 'Storage',
        total: '{n} entries'
      }
    };

    function langOf(ctx) {
      try {
        const service = ctx && typeof ctx.get === 'function' ? ctx.get('locale') : undefined;
        const v = service && typeof service.getLocale === 'function' ? service.getLocale() : undefined;
        const act = v && typeof v === 'object' ? (v.act || v.id || v.locale) : v;
        return String(act || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
      } catch {
        return 'zh';
      }
    }

    function useLocale(ctx) {
      const service = (() => {
        try { return ctx && typeof ctx.get === 'function' ? ctx.get('locale') : undefined; }
        catch { return undefined; }
      })();
      const subscribe = useCallback(
        l => (service && typeof service.subscribe === 'function' ? service.subscribe(l) : () => {}),
        [service]
      );
      const getSnapshot = useCallback(() => {
        try {
          const v = service && typeof service.getLocale === 'function' ? service.getLocale() : undefined;
          const act = v && typeof v === 'object' ? (v.act || v.id || v.locale) : v;
          return typeof act === 'string' ? act : '';
        } catch { return ''; }
      }, [service]);
      const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      const lang = String(active || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
      return {
        lang,
        t: (k, vars) => {
          let s = (I18N[lang] || I18N.zh)[k];
          if (s === undefined) s = I18N.zh[k];
          if (s === undefined) return k;
          if (vars) for (const [a, b] of Object.entries(vars)) s = String(s).split('{' + a + '}').join(String(b));
          return s;
        }
      };
    }

    /* ----------------------------------------------------------------- data */
    function useMistakes() {
      const [state, setState] = useState({ loading: true, ok: false, data: null, error: '' });
      const buildRef = useRef(null);

      const load = useCallback(async () => {
        try {
          const res = await fetch(ROUTE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}'
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const data = await res.json();
          // Deploying a new client.js only takes effect after a page reload; the
          // build id lets this mounted section notice and reload itself.
          if (typeof data.build === 'string' && data.build) {
            if (buildRef.current === null) buildRef.current = data.build;
            else if (buildRef.current !== data.build) { window.location.reload(); return; }
          }
          setState({ loading: false, ok: data.ok !== false, data, error: data.error || '' });
        } catch (e) {
          setState({ loading: false, ok: false, data: null, error: String(e && e.message ? e.message : e) });
        }
      }, []);

      useEffect(() => {
        let alive = true;
        load();
        const timer = setInterval(() => { if (alive) load(); }, 12000);
        return () => { alive = false; clearInterval(timer); };
      }, [load]);

      return { ...state, reload: load };
    }

    /* ---------------------------------------------------------------- style */
    const S = {
      wrap: {
        padding: '22px 28px 40px',
        maxWidth: 860,
        fontSize: 13,
        lineHeight: 1.6,
        color: 'var(--dsw-alias-label-primary)',
        boxSizing: 'border-box'
      },
      header: {
        display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 4
      },
      title: { fontSize: 18, fontWeight: 700 },
      count: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' },
      subtitle: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', marginBottom: 16 },
      row: {
        borderTop: '1px solid var(--dsw-alias-border-l1)'
      },
      catButton: {
        width: '100%', display: 'flex', alignItems: 'center', gap: 8,
        border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left',
        padding: '10px 0', color: 'var(--dsw-alias-label-primary)'
      },
      caret: { fontSize: 10, color: 'var(--dsw-alias-label-tertiary)', width: 10, flex: '0 0 auto' },
      catName: { fontSize: 13, fontWeight: 600, flex: 1 },
      catCount: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' },
      entry: { padding: '2px 0 14px 20px' },
      fieldLabel: { fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)', marginTop: 6 },
      fieldText: { fontSize: 12, color: 'var(--dsw-alias-label-primary)' },
      lessonText: { fontSize: 12, color: 'var(--dsw-alias-label-primary)', fontWeight: 500 },
      footer: {
        marginTop: 18, paddingTop: 12,
        borderTop: '1px solid var(--dsw-alias-border-l1)',
        fontSize: 11, lineHeight: 1.7, color: 'var(--dsw-alias-label-tertiary)'
      },
      error: {
        margin: '10px 0', padding: '8px 10px', fontSize: 12,
        color: 'var(--dsw-alias-state-error-primary)',
        border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6
      },
      empty: { pad: '14px 0', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' },
      refresh: {
        marginLeft: 'auto', fontSize: 11, padding: '3px 10px', cursor: 'pointer',
        color: 'var(--dsw-alias-label-secondary)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 6
      }
    };

    /* ------------------------------------------------------------- section */
    function Section(props) {
      const ctx = props && props.ctx;
      const { t } = useLocale(ctx);
      const { loading, ok, data, error, reload } = useMistakes();
      const [open, setOpen] = useState({});

      const entries = data && Array.isArray(data.mistakes) ? data.mistakes : [];
      const groups = new Map();
      for (const m of entries) {
        const c = Number(m.count) > 0 ? Number(m.count) : 1;
        const g = groups.get(m.cat) || { cat: m.cat, count: 0, items: [] };
        g.count += c;
        g.items.push(m);
        groups.set(m.cat, g);
      }
      const list = [...groups.values()].sort((a, b) => b.count - a.count);

      return h('div', { style: S.wrap },
        h('div', { style: S.header },
          h('div', { style: S.title }, t('title')),
          h('div', { style: S.count }, t('total', { n: entries.length })),
          h('button', { type: 'button', style: S.refresh, onClick: reload }, t('refresh'))
        ),
        h('div', { style: S.subtitle }, t('subtitle')),
        !ok && !loading
          ? h('div', { style: S.error }, (error ? t('readFail') + ': ' + error : t('readFail')))
          : null,
        loading
          ? h('div', { style: S.empty }, t('loading'))
          : entries.length === 0
            ? h('div', null,
                h('div', { style: S.empty }, t('empty')),
                h('div', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' } }, t('emptyHint'))
              )
            : h('div', null, list.map(g => {
                const isOpen = open[g.cat] === true;
                return h('div', { key: g.cat, style: S.row },
                  h('button', {
                    type: 'button',
                    style: S.catButton,
                    onClick: () => setOpen(p => ({ ...p, [g.cat]: !isOpen }))
                  },
                    h('span', { style: S.caret }, isOpen ? '▾' : '▸'),
                    h('span', { style: S.catName }, g.cat),
                    h('span', { style: S.catCount }, t('times', { n: g.count }))
                  ),
                  isOpen
                    ? h('div', { style: S.entry },
                        g.items.map((m, i) => h('div', { key: m.id || i, style: { marginBottom: 12 } },
                          h('div', { style: S.fieldLabel }, t('scene')),
                          h('div', { style: S.fieldText }, m.scene || '—'),
                          h('div', { style: S.fieldLabel }, t('cause')),
                          h('div', { style: S.fieldText }, (m.cause || m.mistake) || '—'),
                          h('div', { style: S.fieldLabel }, t('fix')),
                          h('div', { style: S.lessonText }, (m.fix || m.lesson) || '—'),
                          h('div', { style: S.fieldLabel }, t('when')),
                          h('div', { style: S.fieldText }, (m.when || m.last || m.first) || '—'),
                          h('div', { style: S.fieldLabel }, t('machine')),
                          h('div', { style: S.fieldText }, m.machine || '—'),
                          h('div', { style: S.fieldLabel }, t('env')),
                          h('div', { style: S.fieldText }, m.env || '—')
                        ))
                      )
                    : null
                );
              })),
        h('div', { style: S.footer },
          h('div', null, t('inject') + ': ' + ((data && data.brief) ? data.brief : t('noneInject'))),
          data && data.store && data.store.path
            ? h('div', null, t('store') + ': ' + data.store.path)
            : null
        )
      );
    }

    /* ------------------------------------------------------------------ icon */
    function Icon(props) {
      const size = typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16',
        'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' }
      },
        h('path', {
          d: 'M4 2.2h8v11.6L8 11.2 4 13.8V2.2z',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round'
        }),
        h('path', {
          d: 'M6.4 5.2h3.2M6.4 7.4h3.2',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round'
        })
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // Settings sidebar section. The old sidebar.panellist / main / shell.overlay
        // registrations are gone on purpose: the plugin has one surface now.
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'mistake-book',
          order: 70,
          label: () => (langOf(ctx) === 'en' ? 'Mistake Book' : '错题本')
        }, (props) => h(Section, { ...(props || {}), ctx })));

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'mistake-book'
        }, (props) => h(Icon, props || {})));
      }
    };
  }
});
