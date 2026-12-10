/* dsh-operation-review — read-only operation journal & five-axis review panel.
 * Only requires React. No host packages, no custom DOM outside the slot, no
 * network. Visual language follows dsh-context: real --dsw-alias-* tokens,
 * compact cards, segmented control, fine rules, colored legend and pulses.
 */
window.__ModuleLoader__.load({
  id: 'dsh-operation-review',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } = React;

    const ID = 'dsh-operation-review';
    const LS_KEY = ID + '.records.v1';
    const PREF_KEY = ID + '.stage.v1';
    const PREF_SESSION = ID + '.session.v1';
    const LIST_PAGE = 15;
    const ROUTE_PATH = '/api/dsh-operation-review/ops';

    /* ---------------------------------------------------------------- locale */
    const I18N = {
      zh: {
        title: '操作复盘',
        subtitle: '只读 · 记录本会话的操作并做五维复盘',
        stage: '阶段',
        stages: { hour: '按小时（累计）', day: '今天', all: '全部' },
        hourInfo: '今天已累计 {d}，计入第 {h} 小时档（不足一小时按一小时计）',
        widget: {
          title: '最近操作',
          hide: '隐藏挂件',
          resize: '拖动调整大小',
          avg: '均分 {n}'
        },
        toolKinds: {
          shell: '命令', read: '读取', search: '检索', edit: '修改',
          web: '联网', job: '任务', skill: '技能', agent: '代理', other: '操作'
        },
        rule: {
          show: '规则',
          hide: '收起',
          axesTitle: '五维含义与单条打分依据',
          aggregate: '面板显示的是当前阶段内所有操作单条得分的平均值，与右上角挂件用的是同一套规则；挂件只显示最近一条操作。五个维度都是分数越高越好，风险维度高分表示越安全。',
          axisDesc: {
            eff: '是否一次做对：没重试的成功 90，重试后才成功 55，失败 40。',
            info: '记录里是否写清了操作对象和参数：两者都有 90，只有其一 66，都没有 40。',
            exec: '是否成功：成功 96，失败 30。',
            result: '结果是否干净：成功且无附加错误码 92，成功但带错误码 70，失败 34。',
            risk: '风险控制，越高越安全：高风险动作（递归删除、--force、改写历史等）40，普通成功 95，失败 58。'
          },
          gradeTitle: '等级划分'
        },
        recFilters: { all: '全部', high: '高风险', fail: '失败' },
        recView: { list: '列表', group: '分组' },
        mistake: {
          title: '错题本',
          empty: '还没有错题记录。错题本在 D:\\Record.dsh\\DSH错题本 下。',
          scene: '题目',
          what: '错在哪',
          lesson: '教训',
          times: '×{n}',
          hint: '只收“下次能做得更好”的判断错误，环境限制不算。'
        },
        status: {
          title: 'DSH 状态',
          untitled: '未命名会话',
          serverOn: '服务端 {v}',
          serverStale: '⚠ 服务端未更新（界面已新，完全退出并重开 DSH 才生效）',
          axes: { throughput: '使用强度', stability: '稳定性', responsiveness: '响应速度', load: '负载余量', quality: '会话质量' },
          short: { throughput: '强度', stability: '稳定', responsiveness: '响应', load: '余量', quality: '质量' },
          measure: {
            throughput: '{n} 次（只反映用量，不代表好坏）',
            stability: '{p}% 成功（越高越少出错）',
            responsiveness: '中位 {ms}ms · 行业 p50 {ref}ms（越高越快）',
            load: '{sessions} 个会话 · {mb} MB（越高越轻松）',
            quality: '平均 {score} 分（越高操作越好）'
          },
          sessionsTitle: '会话评级',
          expand: '展开五项',
          collapse: '收起',
          noOps: '无操作',
          currentMark: '当前',
          archivedNote: '已排除 {n} 个归档会话（不计入任何统计）。',
          overallTitle: '整机总评',
          overallNote: '与上面会话级的五维不同：这五项只在整机层面成立。除「使用强度」外，越靠外越好；使用强度只反映用量，不代表好坏。',
          fleet: '这台 DSH 共 {sessions} 个会话、合计 {total} MB，最长 {longest} MB；它们不进入当前对话，因此不计入评分。',
          fleetNote: '评分只按当前会话算——其他会话的历史不会进入模型上下文。',
          verdict: { better: '优于行业', even: '接近行业', worse: '低于行业', na: '—' },
          band: { light: '轻', mid: '中', heavy: '重', slow: '偏慢', ok: '正常', fast: '较快' },
          ref: '对照基准：Tangle 沙箱实测 {runs} 次（{window}），首条命令 p50 {p50}ms / p95 {p95}ms。仅作量级参考——机型、模型与任务不同，不能直接等同。除响应速度外，其余四维无公开同类基准，显示的是绝对量与经验分档。',
          empty: '数据不足，先执行几次操作再来看。'
        },
        grade: {
          title: '等级',
          weighted: '综合分 {n}',
          rule: '综合分 = 执行有效性 25% + 结果有效性 25% + 风险评估 20% + 信息有效性 15% + 执行效率 15%；≥90 S，≥80 A，≥70 B，≥60 C，≥45 D，其余 E',
          grades: {
            S: '卓越 · 动作精准、风险低、信息完整',
            A: '优秀 · 执行可靠、基本无风险',
            B: '良好 · 结果达标，仍有优化空间',
            C: '合格 · 能完成，但效率或信息偏弱',
            D: '偏低 · 存在失败、重复或高风险环节',
            E: '需改进 · 失败或高风险占主导'
          }
        },
        summary: '摘要',
        radar: '五维评价',
        advice: '结合式评鉴',
        empty: '暂无可记录的操作。工具调用发生后会出现在这里。',
        noData: '该阶段还没有足够的操作记录。',
        axes: { eff: '一次做对率', info: '记录完整度', exec: '执行成功率', result: '结果干净度', risk: '风险控制' },
        recordTime: '时间', recordWhere: '位置', recordWhat: '操作', recordResult: '操作记录',
        ok: '成功', fail: '失败', riskHigh: '高风险',
        count: '共 {n} 条操作',
        clear: '清空记录', clearAsk: '确定清空本机记录？（不影响会话）',
        sourceHint: '数据来源：当前会话的工具调用与轮次；仅保存在本机浏览器。',
        derived: '说明：评分为规则化自动计算，评语由本插件按同一批事实自动生成。',
        sessionLine: '会话：{id}',
        sessionPick: '会话',
        warn: {
          noLiveSession: '宿主暂无可读会话，面板暂停记录。',
          sessionNotFound: '所选会话已不存在，请切换。',
          readFailed: '读取会话事件失败。',
          noEventReader: '宿主未提供事件读取接口。',
          route: '数据请求失败'
        },
        noSession: '当前没有可用会话，面板暂停记录。',
        refresh: '刷新',
        showAll: '显示全部 {n} 条',
        showLess: '收起',
        facts: {
          total: '共 {n} 条操作，成功 {ok} 条、失败 {fail} 条（成功率 {rate}%）。',
          spread: '涉及 {what} 种操作、{where} 个位置。',
          interval: '相邻操作平均间隔 {sec} 秒。',
          intervalNA: '操作间隔不可计算。',
          repeat: '出现 {n} 次连续同类操作。',
          noRepeat: '无连续重复操作。',
          risk: '标记 {n} 次高风险操作（删除/改配置/外部发送）。',
          noRisk: '未出现高风险操作。',
          weakest: '五维中最强的是「{strong}」（{strongV}），最弱的是「{weak}」（{weakV}）；后续优先补强最弱项。'
        },
        advise: {
          fixFail: '失败操作 {n} 条，下一步先定位最近一次失败（{when} 附近的 {what}）再继续。',
          keepSafe: '本阶段有 {n} 条高风险操作；保持「先归档、后删除、逐项授权」的既有做法。',
          mergeRepeat: '连续同类操作 {n} 次，建议合并为一次或改成批量处理。',
          stablePath: '成功率 {rate}%，当前路径稳定，可按同样顺序推进剩余工作。',
          insufficient: '现有信息不足以形成明确建议；继续按当前节奏操作并积累记录。'
        }
      },
      en: {
        title: 'Operation review',
        subtitle: 'Read-only · records this session’s operations and reviews them on five axes',
        stage: 'Stage',
        stages: { hour: 'By hour (cumulative)', day: 'Today', all: 'All' },
        hourInfo: 'Accumulated {d} today → hour bucket {h} (a partial hour counts as one)',
        widget: {
          title: 'Latest operation',
          hide: 'Hide widget',
          resize: 'Drag to resize',
          avg: 'avg {n}'
        },
        toolKinds: {
          shell: 'Shell', read: 'Read', search: 'Search', edit: 'Edit',
          web: 'Web', job: 'Job', skill: 'Skill', agent: 'Agent', other: 'Op'
        },
        rule: {
          show: 'Rules',
          hide: 'Collapse',
          axesTitle: 'What each axis means, and how one operation is scored',
          aggregate: 'The panel shows the mean of the per-operation scores for the current stage, using the same rules as the widget in the corner; the widget only shows the latest operation. A higher score is better on all five axes, so a high risk score means safer.',
          axisDesc: {
            eff: 'Whether it worked first time: success with no retry 90, success only after a retry 55, failure 40.',
            info: 'Whether the record states what was acted on and with what arguments: both 90, one 66, neither 40.',
            exec: 'Whether it succeeded: success 96, failure 30.',
            result: 'Whether the outcome is clean: success with no extra error code 92, success with one 70, failure 34.',
            risk: 'Risk control, higher is safer: a high-risk action (recursive delete, --force, history rewrite) 40, an ordinary success 95, a failure 58.'
          },
          gradeTitle: 'Grade scale'
        },
        recFilters: { all: 'All', high: 'High risk', fail: 'Failed' },
        recView: { list: 'List', group: 'Grouped' },
        mistake: {
          title: 'Mistake book',
          empty: 'No entries yet. The book lives in D:\\Record.dsh\\DSH错题本.',
          scene: 'Situation',
          what: 'What went wrong',
          lesson: 'Lesson',
          times: '×{n}',
          hint: 'Only judgement errors a next attempt can avoid; environment limits are excluded.'
        },
        status: {
          title: 'DSH status',
          untitled: 'Untitled Session',
          serverOn: 'Host {v}',
          serverStale: '⚠ Host not reloaded (UI is newer; fully quit and reopen DSH)',
          axes: { throughput: 'Usage volume', stability: 'Stability', responsiveness: 'Responsiveness', load: 'Headroom', quality: 'Session quality' },
          short: { throughput: 'Vol', stability: 'Sta', responsiveness: 'Rsp', load: 'Hdr', quality: 'Qly' },
          measure: {
            throughput: '{n} ops (usage only, not good or bad)',
            stability: '{p}% success (higher = fewer errors)',
            responsiveness: 'median {ms}ms · industry p50 {ref}ms (higher = faster)',
            load: '{sessions} Sessions · {mb} MB (higher = more headroom)',
            quality: 'average {score} (higher = better operations)'
          },
          sessionsTitle: 'Session grades',
          expand: 'Show five axes',
          collapse: 'Collapse',
          noOps: 'no operations',
          currentMark: 'current',
          archivedNote: '{n} archived Sessions excluded from every figure.',
          overallTitle: 'Whole-DSH review',
          overallNote: 'Not the Session axes averaged: these five only exist at fleet level. Further out is better for every axis except Usage volume, which only counts activity.',
          fleet: 'This DSH holds {sessions} Sessions, {total} MB total, largest {longest} MB; they never enter this conversation, so they are not scored.',
          fleetNote: 'The score is per-Session: history from other Sessions does not enter the model context.',
          verdict: { better: 'faster than industry', even: 'near industry', worse: 'slower than industry', na: '—' },
          band: { light: 'light', mid: 'medium', heavy: 'heavy', slow: 'slow', ok: 'normal', fast: 'fast' },
          ref: 'Reference: Tangle sandbox benchmark, {runs} production runs ({window}); first command p50 {p50}ms / p95 {p95}ms. Scale reference only — hosts, models and workloads differ. The other four axes have no public counterpart; they show absolute values on an empirical band.',
          empty: 'Not enough data yet; run a few operations first.'
        },
        grade: {
          title: 'Grade',
          weighted: 'Weighted {n}',
          rule: 'Weighted = exec 25% + result 25% + risk 20% + info 15% + eff 15%; ≥90 S, ≥80 A, ≥70 B, ≥60 C, ≥45 D, else E',
          grades: {
            S: 'Outstanding · precise, low-risk, complete',
            A: 'Excellent · reliable, essentially no risk',
            B: 'Good · on target, still improvable',
            C: 'Fair · works, but weak efficiency or detail',
            D: 'Low · failures, repeats or high risk present',
            E: 'Needs work · failures or high risk dominate'
          }
        },
        summary: 'Summary',
        radar: 'Five-axis review',
        advice: 'Combined assessment',
        empty: 'No operations to record yet. Tool calls will appear here.',
        noData: 'Not enough operations in this stage yet.',
        axes: { eff: 'First-try rate', info: 'Record completeness', exec: 'Success rate', result: 'Result cleanliness', risk: 'Risk control' },
        recordTime: 'Time', recordWhere: 'Where', recordWhat: 'Operation', recordResult: 'Operations',
        ok: 'ok', fail: 'failed', riskHigh: 'high risk',
        count: '{n} operations',
        clear: 'Clear records', clearAsk: 'Clear local records? (session is untouched)',
        sourceHint: 'Source: this session’s tool calls and turns; stored locally in the browser only.',
        derived: 'Note: scores are rule-based; the narrative is generated by this plugin from the same facts.',
        sessionLine: 'Session: {id}',
        sessionPick: 'Session',
        warn: {
          noLiveSession: 'No readable Session on the host; recording is paused.',
          sessionNotFound: 'The selected Session no longer exists; pick another.',
          readFailed: 'Failed to read this Session’s events.',
          noEventReader: 'The host exposes no event reader.',
          route: 'Data request failed'
        },
        noSession: 'No live session available; recording is paused.',
        refresh: 'Refresh',
        showAll: 'Show all {n}',
        showLess: 'Collapse',
        facts: {
          total: '{n} operations: {ok} ok, {fail} failed ({rate}% success).',
          spread: '{what} distinct operations across {where} locations.',
          interval: 'Average gap between operations: {sec}s.',
          intervalNA: 'Operation interval is not computable.',
          repeat: '{n} consecutive same-kind operation(s).',
          noRepeat: 'No consecutive repeated operations.',
          risk: '{n} high-risk operation(s) (delete/config change/external send).',
          noRisk: 'No high-risk operations.',
          weakest: 'Strongest axis: {strong} ({strongV}); weakest: {weak} ({weakV}). Strengthen the weakest next.'
        },
        advise: {
          fixFail: '{n} failed operation(s). Locate the latest failure (near {when}, {what}) before continuing.',
          keepSafe: '{n} high-risk operation(s) this stage; keep the archive-first, authorize-each-step practice.',
          mergeRepeat: '{n} consecutive same-kind operations; merge them or batch them.',
          stablePath: '{rate}% success; the path is stable, continue in the same order.',
          insufficient: 'Not enough information for a clear recommendation; keep operating and accumulate records.'
        }
      }
    };

    /**
     * Resolve the UI language from the HOST locale service, not navigator.language:
     * DSH keeps its own language setting, and `ctx.get('locale')` is the verified
     * source (error-monitor reads it the same way). Falls back to zh.
     */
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
      // Keys are dotted paths ('facts.total', 'axes.eff'): resolve them through
      // the nested locale objects, not as flat lookups, or the key itself leaks
      // into the UI.
      const dig = (obj, path) => path.split('.').reduce((o, p) => (o === null || o === undefined ? undefined : o[p]), obj);
      return { lang, t: (k, vars) => {
        let s = dig(I18N[lang] || I18N.zh, k);
        if (s === undefined) s = dig(I18N.zh, k);
        if (s === undefined) return k;
        if (vars) for (const [a, b] of Object.entries(vars)) s = String(s).split('{' + a + '}').join(String(b));
        return s;
      }};
    }

    /* ------------------------------------------- live session event source */
    // Verified against @alb233/dsh-error-monitor in this profile:
    //   sessions service -> binding(sessionId).session -> session.eventSource
    //   eventSource.getSnapshot() => { entries: [...] }, subscribe(listener)
    //   entry = { type:'event'|'durable', event:{ type, seq, time, data } }
    //   tool/call data = { callId, name, arguments, turn }
    //   tool/result data carries callId and result payload.
    /* --------------------------------------------------------------- records */
    function loadRecords() {
      try { const v = JSON.parse(localStorage.getItem(LS_KEY)); return Array.isArray(v) ? v : []; }
      catch { return []; }
    }
    function saveRecords(rows) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(rows.slice(-5000))); } catch {}
    }

    const AXES = ['eff', 'info', 'exec', 'result', 'risk'];

    /**
     * Axes for the DSH status radar. Different question from the operation review:
     * that one asks "how good were the actions", this one asks "how healthy is this
     * instance right now". Every value comes from the Host's measurements.
     */
    const STATUS_AXES = ['throughput', 'stability', 'responsiveness', 'load', 'quality'];

    /**
     * Grade system. A single weighted score folds the five axes, then maps to one
     * of six grades. Weights favour whether the action actually worked (exec,
     * result) over how it was performed, and keep risk as a heavy negative.
     *
     *   score = 0.25*exec + 0.25*result + 0.20*risk + 0.15*info + 0.15*eff
     *
     *   S ≥ 90   A ≥ 80   B ≥ 70   C ≥ 60   D ≥ 45   E < 45
     */
    const AXIS_WEIGHTS = { exec: 0.25, result: 0.25, risk: 0.20, info: 0.15, eff: 0.15 };
    const GRADES = [
      { key: 'S', min: 90, color: '#7c3aed', bg: 'linear-gradient(135deg,#8b5cf6,#6d28d9)', label: '卓越' },
      { key: 'A', min: 80, color: '#059669', bg: 'linear-gradient(135deg,#10b981,#047857)', label: '优秀' },
      { key: 'B', min: 70, color: '#0284c7', bg: 'linear-gradient(135deg,#0ea5e9,#0369a1)', label: '良好' },
      { key: 'C', min: 60, color: '#d97706', bg: 'linear-gradient(135deg,#f59e0b,#b45309)', label: '合格' },
      { key: 'D', min: 45, color: '#ea580c', bg: 'linear-gradient(135deg,#f97316,#c2410c)', label: '偏低' },
      { key: 'E', min: -1, color: '#dc2626', bg: 'linear-gradient(135deg,#ef4444,#b91c1c)', label: '需改进' }
    ];
    /** Grade letter -> colour, for the compact per-Session badge. */
    const GRADE_COLOR = Object.fromEntries(GRADES.map(g => [g.key, g.color]));
    function weightedScore(axes) {
      let sum = 0, wsum = 0;
      for (const a of AXES) {
        const w = AXIS_WEIGHTS[a] || 0;
        sum += (Number(axes[a]) || 0) * w;
        wsum += w;
      }
      return wsum > 0 ? sum / wsum : 0;
    }
    function gradeOf(axes) {
      const score = Math.round(weightedScore(axes));
      const g = GRADES.find(x => score >= x.min) || GRADES[GRADES.length - 1];
      return { score, key: g.key, color: g.color, bg: g.bg, label: g.label };
    }
    /** Axis short labels for compact radars (one character per axis). */
    const AXIS_SHORT = { eff: '对', info: '全', exec: '成', result: '净', risk: '险' };
    const AXIS_COLORS = {
      eff: 'var(--dsw-alias-brand-primary)',
      info: 'var(--dsw-alias-state-business-primary)',
      exec: 'var(--dsw-alias-state-success-primary)',
      result: 'var(--dsw-alias-state-warn-primary)',
      risk: 'var(--dsw-alias-state-error-primary)'
    };

    function fmtTime(ts) {
      try { return new Date(ts).toLocaleString(); } catch { return String(ts); }
    }
    function dayKey(ts) {
      const d = new Date(ts);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function weekKey(ts) {
      const d = new Date(ts);
      const day = (d.getDay() + 6) % 7;
      const m = new Date(d); m.setDate(d.getDate() - day);
      return 'W:' + dayKey(m.getTime());
    }
    function monthKey(ts) {
      const d = new Date(ts);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    }

    /**
     * Stage windows. 'hour' is cumulative for the current day: it starts at the
     * day's first operation and extends by whole hours, rounding any partial hour
     * up (so 0–60 min counts as hour 1, 61–120 as hour 2, …). This is recomputed
     * on every render tick, so it grows in real time.
     */
    function startOfDay(ts) {
      const d = new Date(ts);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    /**
     * Cumulative hour bucket: count whole hours from the day's FIRST operation to
     * now, rounding a partial hour up (0–60 min → 1, 61–120 → 2, …). The base is
     * the first operation, not midnight — "今天运行了操作就从最开始的操作开始累计".
     */
    function hourSpan(firstTs, nowTs) {
      return Math.max(1, Math.ceil((nowTs - firstTs) / 3600000));
    }
    function selectStage(rows, stage, now) {
      if (stage === 'all') return rows.slice();
      if (stage === 'day') {
        const from = startOfDay(now);
        return rows.filter(r => r.ts >= from && r.ts <= now);
      }
      if (stage === 'hour') {
        const from = startOfDay(now);
        const dayRows = rows.filter(r => r.ts >= from && r.ts <= now);
        if (!dayRows.length) return [];
        const first = dayRows[0].ts;
        const until = first + hourSpan(first, now) * 3600000;
        return dayRows.filter(r => r.ts <= until);
      }
      return rows.slice();
    }
    /** Window description for the hour stage: the bucket number and elapsed time. */
    function stageInfo(rows, stage, now) {
      if (stage !== 'hour') return null;
      const from = startOfDay(now);
      const dayRows = rows.filter(r => r.ts >= from && r.ts <= now);
      if (!dayRows.length) return { hours: 0, elapsedMs: 0 };
      const first = dayRows[0].ts;
      return { hours: hourSpan(first, now), elapsedMs: now - first };
    }
    function fmtDur(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '0m';
      const totalMin = Math.floor(ms / 60000);
      const hh = Math.floor(totalMin / 60);
      const mm = totalMin % 60;
      return hh > 0 ? hh + 'h' + String(mm).padStart(2, '0') + 'm' : mm + 'm';
    }

    /**
     * Rule-based, explainable scoring. Returns structured facts so the panel can
     * render them in the active locale; no display text is baked in here.
     */
    function score(rows) {
      const n = rows.length;
      const empty = { n: 0, ok: 0, fail: 0, okRate: 0, perOp: 0, repeat: 0, riskOps: 0, whatKinds: 0, whereKinds: 0,
        axes: { eff: 0, info: 0, exec: 0, result: 0, risk: 0 }, weakest: 'eff', strongest: 'eff' };
      if (!n) return empty;
      const ok = rows.filter(r => r.status === 'ok').length;
      const fail = n - ok;
      const okRate = ok / n;
      const span = (rows[n - 1].ts - rows[0].ts) / 1000;
      const perOp = n > 1 ? span / (n - 1) : 0;
      const repeat = rows.filter((r, i) => i > 0 && r.what === rows[i - 1].what).length;
      const riskOps = rows.filter(r => r.risk === 'high').length;
      const whereSet = new Set(rows.map(r => r.where).filter(Boolean));
      const whatSet = new Set(rows.map(r => r.what));
      const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
      // ONE scoring source for both views. Each aggregate axis is the arithmetic
      // mean of the same per-operation axis the floating widget draws, so a single
      // operation and the period it belongs to can never disagree about what an
      // axis means. Previously the aggregate used its own formulas and the risk
      // axis subtracted 20 per high-risk operation, which clamps to 0 once a
      // session holds five of them while a safe latest row still read 95.
      const perOpScores = rows.map((r, i) => scoreOne(r, rows[i - 1]));
      const avg = k => Math.round(perOpScores.reduce((s, x) => s + x[k], 0) / n);
      const axes = {
        eff: clamp(avg('eff')),
        info: clamp(avg('info')),
        exec: clamp(avg('exec')),
        result: clamp(avg('result')),
        risk: clamp(avg('risk'))
      };
      const weakest = AXES.slice().sort((a, b) => axes[a] - axes[b])[0];
      const strongest = AXES.slice().sort((a, b) => axes[b] - axes[a])[0];
      return { n, ok, fail, okRate, perOp, repeat, riskOps, whatKinds: whatSet.size, whereKinds: whereSet.size, axes, weakest, strongest };
    }

    /** Render score facts in the active locale. */
    function factLines(s, t) {
      if (!s.n) return [];
      const out = [
        t('facts.total', { n: s.n, ok: s.ok, fail: s.fail, rate: Math.round(s.okRate * 100) }),
        t('facts.spread', { what: s.whatKinds, where: s.whereKinds }),
        s.perOp > 0 ? t('facts.interval', { sec: Math.round(s.perOp) }) : t('facts.intervalNA'),
        s.repeat > 0 ? t('facts.repeat', { n: s.repeat }) : t('facts.noRepeat'),
        s.riskOps > 0 ? t('facts.risk', { n: s.riskOps }) : t('facts.noRisk')
      ];
      out.push(t('facts.weakest', {
        strong: t('axes.' + s.strongest), strongV: s.axes[s.strongest],
        weak: t('axes.' + s.weakest), weakV: s.axes[s.weakest]
      }));
      return out;
    }

    /**
     * Combined assessment: take the facts that are still valid at the end of the
     * stage (success rate, unresolved failures, risk exposure, repetition) and
     * turn them into the next actions. Returns structured items, not display text.
     */
    function advise(rows) {
      if (!rows.length) return [];
      const out = [];
      const fail = rows.filter(r => r.status === 'fail');
      const high = rows.filter(r => r.risk === 'high');
      const repeat = rows.filter((r, i) => i > 0 && r.what === rows[i - 1].what);
      const okRate = rows.filter(r => r.status === 'ok').length / rows.length;
      const lastFail = fail.length ? fail[fail.length - 1] : undefined;
      if (lastFail !== undefined) {
        out.push({ key: 'fixFail', vars: { when: fmtTime(lastFail.ts), what: lastFail.what, n: fail.length } });
      }
      if (high.length) out.push({ key: 'keepSafe', vars: { n: high.length } });
      if (repeat.length >= 2) out.push({ key: 'mergeRepeat', vars: { n: repeat.length } });
      if (okRate >= 0.9) out.push({ key: 'stablePath', vars: { rate: Math.round(okRate * 100) } });
      if (!out.length) out.push({ key: 'insufficient', vars: {} });
      return out;
    }

    /* ------------------------------------------------------------------ view */
    /** Bright, saturated colors for the per-operation mini radar. */
    const MINI_COLORS = ['#2563eb', '#7c3aed', '#059669', '#d97706', '#dc2626'];

    /**
     * Tool names arrive in English (`ops_bash`, `read`, `web_search`, …). Map each
     * to a localized category, a colour and a glyph so the row reads visually
     * instead of as an identifier. Unknown tools keep their name with a neutral
     * chip, never an empty label.
     */
    const TOOL_KINDS = [
      { key: 'shell', re: /^(ops_bash|bash|shell|pwsh|powershell|terminal|exec)/i, color: '#0ea5e9', glyph: '❯' },
      { key: 'read', re: /^(read|view|cat|inspect|stat|glob|list)/i, color: '#10b981', glyph: '◫' },
      { key: 'search', re: /^(grep|search|find|query)/i, color: '#8b5cf6', glyph: '⌕' },
      { key: 'edit', re: /^(edit|write|apply|patch|create|move|copy|delete|remove)/i, color: '#f59e0b', glyph: '✎' },
      { key: 'web', re: /^(web_|fetch|research|http|url|browser)/i, color: '#ec4899', glyph: '◍' },
      { key: 'job', re: /^job_/i, color: '#6366f1', glyph: '⏱' },
      { key: 'skill', re: /^skill/i, color: '#14b8a6', glyph: '✦' },
      { key: 'agent', re: /^(subagent|agent|spawn)/i, color: '#a855f7', glyph: '⚙' }
    ];
    function toolKind(name) {
      const n = String(name || '');
      for (const k of TOOL_KINDS) if (k.re.test(n)) return k;
      return { key: 'other', color: '#64748b', glyph: '•' };
    }
    /** One chip: coloured glyph + localized category; raw name stays as a hint. */
    function ToolChip({ name, t, small }) {
      const k = toolKind(name);
      const label = t('toolKinds.' + k.key);
      return h('span', {
        title: String(name || ''),
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: small ? '0 6px' : '1px 8px',
          borderRadius: 999,
          fontSize: small ? 9.5 : 10.5,
          fontWeight: 700,
          lineHeight: small ? '16px' : '18px',
          color: '#fff',
          background: k.color,
          boxShadow: '0 1px 3px ' + k.color + '55',
          whiteSpace: 'nowrap'
        }
      }, h('span', { style: { fontSize: small ? 9 : 10, opacity: .95 } }, k.glyph), label);
    }

    /**
     * Per-operation five-axis score. Every axis is decided by facts of THIS one
     * operation, so the small radar answers "how good was this single action".
     */
    function scoreOne(r, prev) {
      const ok = r.status === 'ok';
      const high = r.risk === 'high';
      const hasWhere = !!(r.where && String(r.where).trim());
      const hasDetail = !!(r.detail && String(r.detail).trim());
      // "一次做对" and "成功率" used to measure nearly the same thing. eff is now
      // about getting there WITHOUT a retry: a same-tool failure immediately
      // before this row is the observable trace of a second attempt. Single-row
      // callers (widget, mini radar) have no neighbour and assume no retry.
      const retried = !!(prev && prev.what === r.what && prev.status !== 'ok');
      return {
        eff: ok ? (retried ? 55 : 90) : 40,          // 一次做对率
        info: hasWhere && hasDetail ? 90 : hasWhere || hasDetail ? 66 : 40, // 记录完整度
        exec: ok ? 96 : 30,                          // 执行成功率
        result: ok ? (r.reason ? 70 : 92) : 34,      // 结果干净度
        risk: high ? 40 : ok ? 95 : 58               // 风险控制: 越高越安全
      };
    }

    /** Tiny 5-axis radar (no labels) for one operation row. */
    function MiniRadar({ scores }) {
      const size = 34, c = 17, R = 13;
      const pts = AXES.map((a, i) => {
        const ang = -Math.PI / 2 + i * 2 * Math.PI / AXES.length;
        const r = R * (scores[a] / 100);
        return (c + r * Math.cos(ang)).toFixed(1) + ',' + (c + r * Math.sin(ang)).toFixed(1);
      }).join(' ');
      const ring = AXES.map((_, i) => {
        const ang = -Math.PI / 2 + i * 2 * Math.PI / AXES.length;
        return (c + R * Math.cos(ang)).toFixed(1) + ',' + (c + R * Math.sin(ang)).toFixed(1);
      }).join(' ');
      return h('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, style: { flex: '0 0 auto' }, 'aria-hidden': true },
        h('polygon', { points: ring, fill: 'none', stroke: 'var(--dsw-alias-border-l1)', strokeWidth: 0.8 }),
        h('polygon', { points: pts, fill: MINI_COLORS[0], fillOpacity: 0.38, stroke: MINI_COLORS[0], strokeWidth: 1.2 })
      );
    }

    /**
     * Five-axis radar. Default size is deliberately large (300) so the panel's
     * main chart is readable; `compact` drops the labels for the small widget.
     */
    /** Grade badge: big letter on its gradient, plus the localized meaning. */
    function GradeBadge({ axes, t, size, showLabel }) {
      const g = gradeOf(axes);
      const s = typeof size === 'number' ? size : 42;
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 } },
        h('span', {
          style: {
            flex: '0 0 auto',
            width: s, height: s, borderRadius: Math.round(s / 4),
            background: g.bg,
            color: '#fff',
            fontWeight: 900,
            fontSize: Math.round(s * 0.56),
            lineHeight: s + 'px',
            textAlign: 'center',
            letterSpacing: 0,
            boxShadow: '0 2px 8px ' + g.color + '66'
          },
          title: t('grade.grades.' + g.key)
        }, g.key),
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, color: g.color, whiteSpace: 'nowrap' } }, t('grade.weighted', { n: g.score })),
          showLabel
            ? h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' } }, t('grade.grades.' + g.key))
            : null
        )
      );
    }

    function Radar({ axes, t, size: sizeProp, compact, shortLabels, axisKeys, labelOf }) {
      const K = Array.isArray(axisKeys) && axisKeys.length ? axisKeys : AXES;
      const size = typeof sizeProp === 'number' ? sizeProp : 300;
      const cx = size / 2, cy = size / 2;
      // Reserve room for labels in BOTH modes: the compact radar uses one-character
      // axis names, so it still needs an 11px margin or the text is clipped.
      // The compact radar prints one-character axis names outside each vertex.
      // Their boxes must fit inside the viewBox: reserve one full glyph height at
      // the top (the "效" vertex), otherwise the glyph is clipped by the SVG edge.
      const fs = compact ? Math.max(9, Math.round(size / 10)) : Math.max(10, Math.round(size / 22));
      const pad = compact ? Math.max(16, Math.round(size * 0.19)) : 46;
      const R = Math.max(14, size / 2 - pad);
      const labelR = R + (compact ? Math.max(9, Math.round(fs * 0.95)) : 20);
      const pts = K.map((a, i) => {
        const ang = -Math.PI / 2 + i * 2 * Math.PI / K.length;
        const r = R * (axes[a] / 100);
        return { a, x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), lx: cx + labelR * Math.cos(ang), ly: cy + labelR * Math.sin(ang) };
      });
      const ring = f => K.map((_, i) => {
        const ang = -Math.PI / 2 + i * 2 * Math.PI / K.length;
        return (cx + R * f * Math.cos(ang)).toFixed(1) + ',' + (cy + R * f * Math.sin(ang)).toFixed(1);
      }).join(' ');
      return h('svg', { width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, role: 'img', 'aria-label': t('radar'), style: { overflow: 'visible' } },
        h('defs', null,
          h('linearGradient', { id: 'dsh-or-radar-grad', x1: '0', y1: '0', x2: '1', y2: '1' },
            h('stop', { offset: '0%', stopColor: '#2563eb', stopOpacity: 0.55 }),
            h('stop', { offset: '60%', stopColor: '#7c3aed', stopOpacity: 0.45 }),
            h('stop', { offset: '100%', stopColor: '#059669', stopOpacity: 0.4 })
          )
        ),
        [0.25, 0.5, 0.75, 1].map(f => h('polygon', { key: 'r' + f, points: ring(f), fill: 'none', stroke: 'var(--dsw-alias-border-l1)', strokeWidth: compact ? 0.8 : 1.2 })),
        h('polygon', {
          points: pts.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' '),
          fill: 'url(#dsh-or-radar-grad)',
          stroke: '#2563eb',
          strokeWidth: compact ? 1.4 : 2.6,
          strokeLinejoin: 'round'
        }),
        ...pts.map(p => h('g', { key: p.a },
          h('circle', { cx: p.x, cy: p.y, r: compact ? 2 : 4, fill: MINI_COLORS[K.indexOf(p.a)], stroke: '#fff', strokeWidth: compact ? 0.8 : 1.4 }),
          // Axis name is always shown; compact mode uses a one-character label.
          h('text', {
            x: p.lx, y: p.ly,
            fontSize: fs,
            fontWeight: 700,
            textAnchor: 'middle',
            // Center the glyph on its anchor so the top label cannot hang above
            // the viewBox and get clipped.
            dominantBaseline: compact ? 'central' : 'auto',
            fill: compact ? MINI_COLORS[K.indexOf(p.a)] : 'var(--dsw-alias-label-secondary)'
          }, labelOf ? labelOf(p.a, compact) : (compact ? AXIS_SHORT[p.a] : t('axes.' + p.a))),
          // Numeric score only when there is room for it.
          compact ? null : h('text', { x: p.lx, y: p.ly + fs + 4, fontSize: fs + 1, fontWeight: 800, textAnchor: 'middle', fill: MINI_COLORS[K.indexOf(p.a)] }, String(axes[p.a]))
        ))
      );
    }

    /**
     * Explanation panel for the scoring rules. Lives inside the radar card (not a
     * separate sidebar section) and opens from the card's 规则 button.
     */
    function RulePanel({ t }) {
      const row = { display: 'flex', gap: 6, alignItems: 'baseline', padding: '3px 0' };
      const axisColor = i => MINI_COLORS[i];
      return h('div', {
        style: {
          marginTop: 10, padding: '8px 9px',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 8,
          background: 'var(--dsw-alias-bg-layer-2)',
          fontSize: 10, lineHeight: 1.55
        }
      },
        h('div', { style: { fontWeight: 800, fontSize: 10.5, marginBottom: 5, color: 'var(--dsw-alias-label-primary)' } }, t('rule.axesTitle')),
        h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', marginBottom: 5 } }, t('rule.aggregate')),
        ...AXES.map((a, i) => h('div', { key: a, style: row },
          h('span', {
            style: {
              flex: '0 0 auto', fontWeight: 700, color: axisColor(i), minWidth: 62,
              display: 'inline-flex', alignItems: 'center', gap: 4
            }
          },
            h('span', { style: { width: 6, height: 6, borderRadius: 3, background: axisColor(i), flex: '0 0 auto' } }),
            t('axes.' + a)
          ),
          h('span', { style: { color: 'var(--dsw-alias-label-secondary)', flex: 1 } }, t('rule.axisDesc.' + a))
        )),
        h('div', { style: { marginTop: 7, borderTop: '1px dashed var(--dsw-alias-border-l1)', paddingTop: 6 } },
          h('div', { style: { fontWeight: 800, fontSize: 10.5, marginBottom: 4 } }, t('rule.gradeTitle')),
          h('div', { style: { color: 'var(--dsw-alias-label-secondary)', marginBottom: 5 } }, t('grade.rule')),
          ...GRADES.map(g => h('div', { key: g.key, style: { ...row, alignItems: 'center' } },
            h('span', {
              style: {
                width: 20, height: 20, lineHeight: '20px', textAlign: 'center',
                borderRadius: 5, background: g.bg, color: '#fff',
                fontWeight: 900, fontSize: 11, flex: '0 0 auto'
              }
            }, g.key),
            h('span', { style: { flex: 1, color: 'var(--dsw-alias-label-secondary)' } }, t('grade.grades.' + g.key))
          ))
        )
      );
    }

    /** One operation row, shared by the flat and the grouped record views. */
    function RecRow({ r, t }) {
      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8,
          borderTop: '1px solid var(--dsw-alias-border-l1)',
          padding: '6px 0'
        }
      },
        h(MiniRadar, { scores: scoreOne(r) }),
        h('div', { style: { minWidth: 0, flex: 1 } },
          h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            fmtTime(r.ts) + (r.where ? ' · ' + r.where : '')),
          h('div', null,
            h(ToolChip, { name: r.what, t, small: true }),
            r.detail ? h('span', { style: { marginLeft: 6, fontSize: 10, color: 'var(--dsw-alias-label-tertiary)' } }, r.detail) : null,
            h('span', { style: { marginLeft: 6, fontSize: 10, color: r.status === 'ok' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' } }, r.status === 'ok' ? '● ' + t('ok') : '● ' + t('fail')),
            r.status === 'fail' && r.reason ? h('span', { style: { marginLeft: 6, fontSize: 10, color: 'var(--dsw-alias-state-error-primary)' } }, '（' + r.reason + '）') : null,
            r.risk === 'high' ? h('span', { style: { marginLeft: 6, fontSize: 10, color: 'var(--dsw-alias-state-warn-primary)' } }, '▲ ' + t('riskHigh')) : null
          )
        )
      );
    }

    /**
     * Card with a sticky, collapsible header. The header pins to the top of the
     * panel's scroll container, so while scrolling the current section's title
     * stays visible and the next card's title takes over as it arrives.
     *
     * `overflow: hidden` is deliberately NOT set on the section: it would make
     * `position: sticky` inert inside, so the corners are rounded per element.
     */
    /**
     * DSH health radar. Every number comes from the Host's measurements on this
     * Session and this process; the only external figure is the latency band from
     * a published sandbox benchmark, quoted with its source and sample size.
     */
    /**
     * DSH status: one graded row per visible Session, and a whole-machine radar
     * underneath. A Session row expands to its own five axes; those axes are the
     * operation-review axes, so a row means what the rest of the panel means. The
     * machine radar uses different axes, because averaging the Session axes would
     * hide what a fleet view exists to show.
     */
    function StatusCard({ status, t }) {
      const [open, setOpen] = useState({});
      if (!status || !status.total || !status.total.axes) {
        return h(Card, { title: t('status.title') },
          h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 10 } }, t('status.empty'))
        );
      }

      const rows = Array.isArray(status.sessions) ? status.sessions : [];
      const total = status.total;
      const m = total.measures || {};
      const ref = total.reference || {};

      const measureFor = (a) => {
        if (a === 'throughput') return t('status.measure.throughput', { n: m.totalOps || 0 });
        if (a === 'stability') return t('status.measure.stability', { p: m.okRate || 0 });
        if (a === 'responsiveness') return t('status.measure.responsiveness', { ms: m.speedMs || 0, ref: ref.p50 || 0 });
        if (a === 'load') return t('status.measure.load', { sessions: m.sessionsVisible || 0, mb: m.totalMB || 0 });
        return t('status.measure.quality', { score: m.avgScore || 0 });
      };

      const verdict = m.speedMs > 0
        ? (m.speedMs <= ref.p50 ? t('status.verdict.better')
          : m.speedMs <= ref.p95 ? t('status.verdict.even')
          : t('status.verdict.worse'))
        : '';

      return h(Card, {
        title: t('status.title'),
        note: rows.length + ' / ' + (m.totalMB || 0) + ' MB'
      },
        // ---- per-Session grades ----
        h('div', { style: { fontSize: 10, fontWeight: 700, color: 'var(--dsw-alias-label-secondary)', marginBottom: 4 } }, t('status.sessionsTitle')),
        rows.length === 0
          ? h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-label-tertiary)' } }, t('status.empty'))
          : h('div', null, rows.map(s => {
              const isOpen = open[s.id] === true;
              const g = s.grade || '-';
              const colour = GRADE_COLOR[g] || 'var(--dsw-alias-label-tertiary)';
              return h('div', { key: s.id, style: { borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 3 } },
                h('button', {
                  type: 'button',
                  onClick: () => setOpen(p => ({ ...p, [s.id]: !isOpen })),
                  style: {
                    width: '100%', display: 'flex', alignItems: 'center', gap: 6,
                    border: 'none', background: 'none', cursor: 'pointer',
                    padding: '3px 0', textAlign: 'left'
                  }
                },
                  h('span', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', width: 8, flex: '0 0 auto' } }, isOpen ? '▾' : '▸'),
                  h('span', {
                    style: {
                      width: 20, height: 20, lineHeight: '20px', textAlign: 'center',
                      borderRadius: 5, background: colour, color: '#fff',
                      fontWeight: 900, fontSize: 11, flex: '0 0 auto'
                    }
                  }, g),
                  h('span', { style: { fontSize: 10.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                    (s.title || t('status.untitled')) + (s.current ? ' · ' + t('status.currentMark') : '')
                  ),
                  h('span', { style: { fontSize: 9.5, color: 'var(--dsw-alias-label-tertiary)', whiteSpace: 'nowrap' } },
                    s.ops > 0 ? s.ops + ' · ' + s.sizeMB + 'MB'
                      : (s.diag ? t('status.noOps') + ' [' + s.diag + ']' : t('status.noOps'))
                  )
                ),
                isOpen
                  ? h('div', { style: { padding: '4px 0 6px 14px' } },
                      s.axes
                        ? h('div', { style: { display: 'flex', justifyContent: 'center' } },
                            h(Radar, { axes: s.axes, t, size: 150, compact: true }))
                        : null,
                      s.axes
                        ? h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', textAlign: 'center', marginTop: 2 } },
                            AXES.map(a => t('axes.' + a) + ' ' + s.axes[a]).join(' · '))
                        : h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)' } }, t('status.noOps')),
                      s.score !== null && s.score !== undefined
                        ? h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', textAlign: 'center', marginTop: 2 } },
                            t('grade.weighted', { n: s.score }))
                        : null
                    )
                  : null
              );
            })),

        // ---- whole-machine review ----
        h('div', {
          style: {
            marginTop: 10, paddingTop: 8,
            borderTop: '2px solid var(--dsw-alias-border-l2)',
            fontSize: 10, fontWeight: 700, color: 'var(--dsw-alias-label-primary)'
          }
        }, t('status.overallTitle')),
        h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-dimmed)', marginBottom: 4 } }, t('status.overallNote')),
        h('div', { style: { display: 'flex', justifyContent: 'center' } },
          h(Radar, {
            axes: total.axes,
            t,
            size: 200,
            axisKeys: STATUS_AXES,
            // Two-character labels on the radar; the full name and its direction
            // are spelled out in the row list below, where there is room.
            labelOf: (a) => t('status.short.' + a)
          })
        ),
        h('div', { style: { marginTop: 4 } },
          STATUS_AXES.map((a, i) => h('div', {
            key: a,
            style: { display: 'flex', alignItems: 'baseline', gap: 7, padding: '3px 0', borderTop: '1px solid var(--dsw-alias-border-l1)' }
          },
            h('span', { style: { fontSize: 10, fontWeight: 700, minWidth: 58, color: MINI_COLORS[i] } }, t('status.axes.' + a)),
            h('span', { style: { fontSize: 12, fontWeight: 800, minWidth: 24, color: MINI_COLORS[i] } }, String(total.axes[a] === undefined ? 0 : total.axes[a])),
            h('span', { style: { fontSize: 9.5, color: 'var(--dsw-alias-label-secondary)', flex: 1 } }, measureFor(a)),
            a === 'responsiveness' && verdict
              ? h('span', {
                  style: {
                    fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap',
                    color: verdict === t('status.verdict.better') ? 'var(--dsw-alias-state-success-primary)'
                      : verdict === t('status.verdict.worse') ? 'var(--dsw-alias-state-error-primary)'
                      : 'var(--dsw-alias-state-warn-primary)'
                  }
                }, verdict)
              : null
          ))
        ),
        m.sessionsArchived > 0
          ? h('div', { style: { marginTop: 5, fontSize: 9, color: 'var(--dsw-alias-label-dimmed)' } },
              t('status.archivedNote', { n: m.sessionsArchived }))
          : null,
        // Makes "the Host has not been restarted yet" visible instead of leaving
        // the user to guess why a deployed fix is not in effect.
        h('div', {
          style: {
            marginTop: 5, fontSize: 9,
            color: total.serverVersion ? 'var(--dsw-alias-label-dimmed)' : 'var(--dsw-alias-state-warn-primary)'
          }
        }, total.serverVersion ? t('status.serverOn', { v: total.serverVersion }) : t('status.serverStale')),
        h('div', {
          style: {
            marginTop: 6, fontSize: 9, lineHeight: 1.5,
            color: 'var(--dsw-alias-label-tertiary)',
            borderTop: '1px dashed var(--dsw-alias-border-l1)', paddingTop: 5
          }
        }, t('status.ref', { runs: ref.runs || '—', window: ref.window || '—', p50: ref.p50 || '—', p95: ref.p95 || '—' }))
      );
    }

    /**
     * The mistake book: judgement errors the assistant made, grouped by kind.
     *
     * Collapsed by default on purpose — the useful signal at a glance is "what
     * kind of mistake do I keep making", and the full situation ("题目") is one
     * click away when a lesson actually needs re-reading.
     */
    function MistakeCard({ list, t }) {
      const [open, setOpen] = useState({});
      if (!Array.isArray(list) || list.length === 0) {
        return h(Card, { title: t('mistake.title') },
          h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 10 } }, t('mistake.empty'))
        );
      }
      const byCat = new Map();
      for (const m of list) {
        const c = Number(m.count) > 0 ? Number(m.count) : 1;
        const g = byCat.get(m.cat) || { cat: m.cat, count: 0, items: [] };
        g.count += c;
        g.items.push(m);
        byCat.set(m.cat, g);
      }
      const cats = [...byCat.values()].sort((a, b) => b.count - a.count);
      return h(Card, { title: t('mistake.title'), note: list.length + ' / ' + cats.length },
        cats.map(g => {
          const isOpen = open[g.cat] === true;
          return h('div', {
            key: g.cat,
            style: { borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 3 }
          },
            h('button', {
              type: 'button',
              onClick: () => setOpen(p => ({ ...p, [g.cat]: !isOpen })),
              style: {
                width: '100%', display: 'flex', alignItems: 'center', gap: 6,
                border: 'none', background: 'none', cursor: 'pointer',
                padding: '3px 0', textAlign: 'left'
              }
            },
              h('span', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', width: 8, flex: '0 0 auto' } }, isOpen ? '▾' : '▸'),
              h('span', { style: { fontSize: 10.5, fontWeight: 700, color: 'var(--dsw-alias-label-primary)', flex: 1 } }, g.cat),
              h('span', { style: { fontSize: 10, fontWeight: 800, color: '#dc2626' } }, t('mistake.times', { n: g.count }))
            ),
            isOpen
              ? h('div', { style: { padding: '2px 0 6px 14px' } },
                  g.items.map((m, i) => h('div', { key: i, style: { marginBottom: 6, fontSize: 9.5, lineHeight: 1.55 } },
                    h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('mistake.scene') + ': ' + (m.scene || '—')),
                    h('div', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('mistake.what') + ': ' + (m.mistake || '—')),
                    h('div', { style: { color: 'var(--dsw-alias-state-success-primary)' } }, t('mistake.lesson') + ': ' + (m.lesson || '—'))
                  ))
                )
              : null
          );
        }),
        h('div', { style: { marginTop: 6, fontSize: 9, color: 'var(--dsw-alias-label-dimmed)' } }, t('mistake.hint'))
      );
    }

    function Card({ title, children, note, accent, action, defaultOpen }) {
      const [open, setOpen] = useState(defaultOpen !== false);
      const bar = accent || 'linear-gradient(90deg,#2563eb,#7c3aed 55%,#059669)';
      return h('section', {
        style: {
          border: '1px solid var(--dsw-alias-border-l2)',
          borderRadius: 10,
          margin: '10px 0',
          background: 'var(--dsw-alias-bg-layer-1)',
          boxShadow: '0 1px 2px rgba(15,23,42,.06), 0 4px 12px rgba(15,23,42,.04)'
        }
      },
        h('div', {
          style: {
            position: 'sticky',
            top: -1,
            zIndex: 3,
            background: 'var(--dsw-alias-bg-layer-1)',
            borderTopLeftRadius: 9,
            borderTopRightRadius: 9,
            borderBottom: open ? '1px solid var(--dsw-alias-border-l1)' : 'none',
            // A soft drop keeps the pinned header readable over scrolling rows.
            boxShadow: open ? '0 2px 6px rgba(15,23,42,.05)' : 'none'
          }
        },
          h('div', { style: { height: 2.5, background: bar, borderTopLeftRadius: 9, borderTopRightRadius: 9 } }),
          h('div', {
            onClick: () => setOpen(v => !v),
            role: 'button',
            title: open ? '收起' : '展开',
            style: {
              display: 'flex', alignItems: 'center', gap: 7,
              padding: '8px 12px',
              cursor: 'pointer',
              userSelect: 'none'
            }
          },
            h('span', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', flex: '0 0 auto', width: 8 } }, open ? '▾' : '▸'),
            h('span', { style: { width: 7, height: 7, borderRadius: 4, background: bar, flex: '0 0 auto' } }),
            h('span', { style: { fontWeight: 700, letterSpacing: .2, color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
            note ? h('span', {
              style: {
                marginLeft: 'auto', fontSize: 10, fontWeight: 600,
                color: 'var(--dsw-alias-label-secondary)',
                background: 'var(--dsw-alias-bg-layer-2)',
                border: '1px solid var(--dsw-alias-border-l1)',
                borderRadius: 999, padding: '1px 8px',
                flex: '0 0 auto'
              }
            }, note) : null,
            action
              ? h('span', {
                  onClick: e => e.stopPropagation(),
                  style: { marginLeft: note ? 5 : 'auto', display: 'inline-flex', flex: '0 0 auto' }
                }, action)
              : null
          )
        ),
        open ? h('div', { style: { padding: '10px 12px 12px' } }, children) : null
      );
    }

    /**
     * Shared data hook: POSTs the Host route and returns the narrowest useful
     * shape. Used by both the sidebar panel and the floating widget so the two
     * never disagree about what the latest operation is.
     */
    function useOps(pickedId, tick) {
      const [remote, setRemote] = useState({ sessions: [], sessionId: null, ops: [], status: null, mistakes: [], warning: '', error: '', loading: true });
      // Watches the client build id so a deployed client.js takes effect without
      // a manual restart: the page reloads itself once the id changes.
      const seenBuild = useRef(null);
      useEffect(() => {
        let alive = true;
        let timer = null;
        const load = async () => {
          try {
            const res = await fetch(ROUTE_PATH, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(pickedId ? { sessionId: pickedId } : {})
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (!alive) return;
            if (typeof data.build === 'string' && data.build) {
              if (seenBuild.current === null) seenBuild.current = data.build;
              else if (seenBuild.current !== data.build) { window.location.reload(); return; }
            }
            setRemote({
              sessions: Array.isArray(data.sessions) ? data.sessions : [],
              sessionId: data.sessionId || null,
              ops: Array.isArray(data.ops) ? data.ops : [],
              // The shape changed in v1.19.0: the fleet axes moved under `total`,
              // so a guard on a top-level `axes` would discard every payload.
              status: data.status && data.status.total && data.status.total.axes ? data.status : null,
              mistakes: Array.isArray(data.mistakes) ? data.mistakes : [],
              warning: typeof data.warning === 'string' ? data.warning : '',
              error: data.ok === false ? String(data.error || 'error') : '',
              loading: false
            });
          } catch (e) {
            if (alive) setRemote(r => ({ ...r, loading: false, error: String(e && e.message ? e.message : e) }));
          }
        };
        load();
        timer = setInterval(load, 8000);
        return () => { alive = false; if (timer !== null) clearInterval(timer); };
      }, [pickedId, tick]);
      return remote;
    }

    /**
     * Floating widget pinned to the bottom-right of the shell (the same seat the
     * pet/announcement widgets use). It always shows THIS latest operation's
     * five-axis radar, so the score is visible without opening the sidebar panel.
     */
    function Widget(props) {
      const ctx = props.ctx;
      const { t } = useLocale(ctx);
      const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(ID + '.widgetHidden') === '1'; } catch { return false; } });
      const [pickedId] = useState(() => { try { return localStorage.getItem(PREF_SESSION) || ''; } catch { return ''; } });
      const [tick, setTick] = useState(0);
      useEffect(() => {
        const id = setInterval(() => setTick(v => v + 1), 8000);
        return () => clearInterval(id);
      }, []);
      const remote = useOps(pickedId, tick);
      const last = remote.ops.length ? remote.ops[remote.ops.length - 1] : undefined;

      // Draggable: position is absolute (left/top) and persisted; defaults to the
      // bottom-right seat, measured once the widget mounts.
      const POS_KEY = ID + '.widgetPos';
      const SIZE_KEY = ID + '.widgetSize';
      const [pos, setPos] = useState(() => {
        try {
          const raw = localStorage.getItem(POS_KEY);
          if (raw) {
            const p = JSON.parse(raw);
            if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
          }
        } catch {}
        return null;
      });
      // Resizable: width drives the radar size; clamped so it stays usable.
      const [width, setWidth] = useState(() => {
        try {
          const v = Number(localStorage.getItem(SIZE_KEY));
          if (Number.isFinite(v) && v >= 168 && v <= 440) return Math.round(v);
        } catch {}
        return 210;
      });
      const dragRef = useRef(null);
      const movedRef = useRef(false);
      const resizeRef = useRef(null);
      useEffect(() => {
        if (pos !== null) return;
        const w = width, h = 140;
        setPos({ x: Math.max(8, window.innerWidth - w - 16), y: Math.max(8, window.innerHeight - h - 96) });
      }, [pos, width]);

      if (hidden || last === undefined) return null;
      const scores = scoreOne(last);
      const grade = gradeOf(scores);
      const kind = toolKind(last.what);
      const radarSize = Math.max(64, Math.round(width * 0.46));

      const onDown = (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (resizeRef.current !== null) return;
        const base = pos || { x: 0, y: 0 };
        dragRef.current = { dx: e.clientX - base.x, dy: e.clientY - base.y };
        movedRef.current = false;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      };
      const onMove = (e) => {
        // Resize takes priority: width follows horizontal movement from the grip.
        if (resizeRef.current !== null) {
          const w = Math.max(168, Math.min(440, Math.round(resizeRef.current.w + (e.clientX - resizeRef.current.x))));
          setWidth(w);
          return;
        }
        if (dragRef.current === null) return;
        const nx = e.clientX - dragRef.current.dx;
        const ny = e.clientY - dragRef.current.dy;
        if (Math.abs(nx - (pos ? pos.x : nx)) > 2 || Math.abs(ny - (pos ? pos.y : ny)) > 2) movedRef.current = true;
        const w = width, h = 140;
        setPos({
          x: Math.max(4, Math.min(window.innerWidth - w - 4, nx)),
          y: Math.max(4, Math.min(window.innerHeight - h - 4, ny))
        });
      };
      const onUp = () => {
        if (resizeRef.current !== null) {
          resizeRef.current = null;
          try { localStorage.setItem(SIZE_KEY, String(width)); } catch {}
          return;
        }
        if (dragRef.current === null) return;
        dragRef.current = null;
        if (movedRef.current) {
          try { if (pos) localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch {}
        }
      };
      const close = (e) => {
        e.stopPropagation();
        setHidden(true);
        try { localStorage.setItem(ID + '.widgetHidden', '1'); } catch {}
      };

      return h('div', {
        onPointerDown: onDown,
        onPointerMove: onMove,
        onPointerUp: onUp,
        onPointerCancel: onUp,
        style: {
          position: 'fixed',
          left: pos ? pos.x : 16,
          top: pos ? pos.y : 96,
          zIndex: 60,
          width: width,
          padding: '9px 10px 10px',
          borderRadius: 14,
          border: '1px solid ' + kind.color + '66',
          background: 'linear-gradient(160deg, rgba(37,99,235,.16), rgba(124,58,237,.14) 60%, rgba(5,150,105,.12))',
          backdropFilter: 'blur(12px) saturate(160%)',
          WebkitBackdropFilter: 'blur(12px) saturate(160%)',
          boxShadow: '0 6px 22px rgba(15,23,42,.18)',
          color: 'var(--dsw-alias-label-primary)',
          fontFamily: 'inherit',
          cursor: dragRef.current === null ? 'grab' : 'grabbing',
          userSelect: 'none',
          touchAction: 'none',
          boxSizing: 'border-box'
        }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5 } },
          h('span', {
            style: {
              width: 8, height: 8, borderRadius: 4,
              background: last.status === 'ok' ? '#059669' : '#dc2626',
              boxShadow: '0 0 0 3px ' + (last.status === 'ok' ? 'rgba(5,150,105,.16)' : 'rgba(220,38,38,.16)')
            }
          }),
          h('span', { style: { fontSize: 10.5, fontWeight: 700, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t('widget.title')),
          h('span', {
            style: { fontSize: 13, fontWeight: 800, color: '#64748b', cursor: 'pointer', lineHeight: 1, padding: '0 2px' },
            // The widget starts a drag on pointerdown; without stopping it here the
            // press turns into a drag and the click never lands, so × did nothing.
            onPointerDown: e => e.stopPropagation(),
            onPointerUp: e => e.stopPropagation(),
            onClick: close,
            role: 'button',
            title: t('widget.hide')
          }, '×')
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h(Radar, { axes: scores, t, size: radarSize, compact: true }),
          h('div', { style: { minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 5 } },
            h(ToolChip, { name: last.what, t }),
            h(GradeBadge, { axes: scores, t, size: Math.max(30, Math.round(radarSize * 0.34)), showLabel: width >= 230 }),
            h('div', { style: { fontSize: 9, color: 'var(--dsw-alias-label-secondary)' } },
              (last.status === 'ok' ? '● ' + t('ok') : '● ' + t('fail')) + (last.risk === 'high' ? '  ▲ ' + t('riskHigh') : '')
            )
          )
        ),
        h('div', { style: { marginTop: 5, display: 'flex', alignItems: 'center', gap: 4 } },
          h('span', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 } },
            last.where || String(last.what || '')),
          h('span', { style: { fontSize: 8.5, color: 'var(--dsw-alias-label-dimmed)', flex: '0 0 auto' } }, '⠿')
        ),
        // Resize grip: drag horizontally to change the widget width.
        h('span', {
          onPointerDown: (e) => {
            if (e.button !== undefined && e.button !== 0) return;
            e.stopPropagation();
            resizeRef.current = { x: e.clientX, w: width };
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
          },
          onPointerMove: onMove,
          onPointerUp: onUp,
          onPointerCancel: onUp,
          title: t('widget.resize'),
          style: {
            position: 'absolute', right: 2, bottom: 2, width: 14, height: 14,
            cursor: 'nwse-resize', borderRadius: 4,
            background: 'linear-gradient(135deg, transparent 45%, ' + kind.color + '99 45%, ' + kind.color + '99 60%, transparent 60%)'
          }
        })
      );
    }

    function Panel(props) {
      const ctx = props.ctx;
      const { lang, t } = useLocale(ctx);
      const [records, setRecords] = useState(loadRecords);
      const [stage, setStage] = useState(() => { try { return localStorage.getItem(PREF_KEY) || 'day'; } catch { return 'day'; } });
      const [now, setNow] = useState(() => Date.now());
      const [tick, setTick] = useState(0);
      const [expanded, setExpanded] = useState(false);
      const [showRule, setShowRule] = useState(false);
      // Records card: three-way filter plus a list/grouped view toggle.
      const [recFilter, setRecFilter] = useState('all');
      const [recView, setRecView] = useState('list');
      const [openGroups, setOpenGroups] = useState({});

      // The sidebar panel is global, so switching Sessions does not remount it.
      // Re-resolve the session periodically and on an explicit refresh; the
      // interval is cleaned up on unmount.
      useEffect(() => {
        const id = setInterval(() => { setNow(Date.now()); setTick(v => v + 1); }, 30000);
        return () => clearInterval(id);
      }, []);

      // Data comes from the Host route registered by index.js. The browser-side
      // `ctx.get('sessions')` is NOT the host sessions service (no get/list), and
      // the `main` slot does not hand this panel a Session, so the panel must ask
      // the Host over the same-origin wire (the browser cookie authenticates it).
      const [pickedId, setPickedId] = useState(() => { try { return localStorage.getItem(PREF_SESSION) || ''; } catch { return ''; } });
      const remote = useOps(pickedId, tick);

      // Host rows are the source of truth; keep them in the same shape as before
      // and persist a local copy so the panel still shows history offline.
      useEffect(() => {
        if (remote.ops.length === 0) return;
        const next = remote.ops
          .filter(r => r && typeof r === 'object' && r.what)
          .map(r => ({
            key: String(r.key || (r.ts + '|' + r.what)),
            ts: Number(r.ts) || Date.now(),
            where: String(r.where || ''),
            what: String(r.what || 'tool'),
            detail: String(r.detail || ''),
            reason: String(r.reason || ''),
            status: r.status === 'fail' ? 'fail' : 'ok',
            risk: r.risk === 'high' ? 'high' : 'low'
          }))
          .sort((a, b) => a.ts - b.ts);
        setRecords(next);
        saveRecords(next);
      }, [remote.ops]);

      // Fallback: accept explicitly supplied operations if a host provides them.
      useEffect(() => {
        const incoming = props.operations || props.ops || props.sessionOps;
        if (!Array.isArray(incoming) || incoming.length === 0) return;
        setRecords(prev => {
          const seen = new Set(prev.map(r => r.key));
          const add = incoming
            .filter(r => r && typeof r === 'object' && r.what)
            .map(r => ({
              key: String(r.key || (r.ts + '|' + r.what)),
              ts: Number(r.ts) || Date.now(),
              where: String(r.where || r.cwd || ''),
              what: String(r.what || r.name || 'tool'),
              detail: '',
              reason: '',
              status: r.status === 'fail' || r.ok === false ? 'fail' : 'ok',
              risk: /delete|remove|write|install|patch|update|push|send/i.test(String(r.what)) ? 'high' : 'low'
            }))
            .filter(r => !seen.has(r.key));
          if (!add.length) return prev;
          const next = prev.concat(add);
          saveRecords(next);
          return next;
        });
      }, [props.operations, props.ops, props.sessionOps]);

      const rows = useMemo(() => selectStage(records, stage, now), [records, stage, now]);
      const scored = useMemo(() => score(rows), [rows]);
      const facts = useMemo(() => factLines(scored, t), [scored, t]);
      const advises = useMemo(() => advise(rows), [rows]);
      const hourInfo = useMemo(() => stageInfo(records, 'hour', now), [records, now]);

      // Records card derivations. Counts are computed on the stage-filtered rows
      // so the tab numbers always match what the list would show.
      const recFiltered = useMemo(() => {
        if (recFilter === 'high') return rows.filter(r => r.risk === 'high');
        if (recFilter === 'fail') return rows.filter(r => r.status === 'fail');
        return rows;
      }, [rows, recFilter]);
      const recCounts = useMemo(() => ({
        all: rows.length,
        high: rows.filter(r => r.risk === 'high').length,
        fail: rows.filter(r => r.status === 'fail').length
      }), [rows]);
      // Grouped view: one bucket per localized tool category, newest first.
      const recGroups = useMemo(() => {
        const map = new Map();
        for (const r of recFiltered) {
          const k = toolKind(r.what);
          if (!map.has(k.key)) map.set(k.key, { kind: k, rows: [] });
          map.get(k.key).rows.push(r);
        }
        return Array.from(map.values())
          .map(g => ({ ...g, rows: g.rows.slice().sort((a, b) => b.ts - a.ts) }))
          .sort((a, b) => b.rows.length - a.rows.length);
      }, [recFiltered]);

      const pickStage = useCallback(s => {
        setStage(s); try { localStorage.setItem(PREF_KEY, s); } catch {}
      }, []);
      const clear = useCallback(() => {
        if (!window.confirm(t('clearAsk'))) return;
        setRecords([]); saveRecords([]);
      }, [t]);

      const seg = s => ({
        border: '1px solid ' + (stage === s ? 'transparent' : 'var(--dsw-alias-border-l1)'),
        borderRadius: 999,
        padding: '4px 12px',
        cursor: 'pointer',
        fontSize: 11,
        fontWeight: stage === s ? 700 : 500,
        transition: 'all .16s ease',
        background: stage === s
          ? 'linear-gradient(90deg,#2563eb,#7c3aed)'
          : 'var(--dsw-alias-bg-layer-2)',
        color: stage === s ? '#fff' : 'var(--dsw-alias-label-secondary)',
        boxShadow: stage === s ? '0 2px 8px rgba(37,99,235,.35)' : 'none'
      });

      // Root is a scroll container: the sidebar gives the panel a bounded height,
      // and without overflow the last card is clipped at the bottom edge.
      return h('div', {
        style: {
          fontSize: 12, lineHeight: 1.55,
          color: 'var(--dsw-alias-label-primary)',
          height: '100%',
          boxSizing: 'border-box',
          overflowY: 'auto',
          overflowX: 'hidden',
          paddingRight: 4,
          scrollbarWidth: 'thin'
        }
      },
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '9px 11px', marginBottom: 8,
            borderRadius: 10,
            background: 'linear-gradient(135deg,rgba(37,99,235,.14),rgba(124,58,237,.12) 55%,rgba(5,150,105,.10))',
            border: '1px solid var(--dsw-alias-border-l1)'
          }
        },
          h('span', {
            style: {
              width: 22, height: 22, borderRadius: 7, flex: '0 0 auto',
              background: 'linear-gradient(135deg,#2563eb,#7c3aed)',
              boxShadow: '0 2px 6px rgba(37,99,235,.35)'
            }
          }),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontWeight: 800, fontSize: 14, letterSpacing: .2, color: 'var(--dsw-alias-label-primary)' } }, t('title')),
            h('div', { style: { fontSize: 10.5, color: 'var(--dsw-alias-label-tertiary)' } }, t('subtitle'))
          )
        ),

        // Warning banner only when the Host could not supply operations.
        remote.warning !== '' && !remote.loading
          ? h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-state-warn-primary)', marginBottom: 6 } },
              t('warn.' + (remote.warning.startsWith('read-failed') ? 'readFailed' : remote.warning)))
          : null,
        remote.error !== ''
          ? h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-state-error-primary)', marginBottom: 6 } }, t('warn.route') + ': ' + remote.error)
          : null,
        remote.sessions.length > 0
          ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 } },
              h('span', { style: { fontSize: 10, color: 'var(--dsw-alias-label-dimmed)', whiteSpace: 'nowrap' } }, t('sessionPick')),
              h('select', {
                value: remote.sessionId ? String(remote.sessionId) : '',
                onChange: e => {
                  const v = e.target.value;
                  setPickedId(v);
                  try { localStorage.setItem(PREF_SESSION, v); } catch {}
                },
                style: {
                  flex: 1, minWidth: 0, fontSize: 10, padding: '2px 4px',
                  color: 'var(--dsw-alias-label-primary)',
                  background: 'var(--dsw-alias-bg-layer-2)',
                  border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 4
                }
              }, remote.sessions.slice().reverse().map(o => h('option', { key: o.id, value: o.id },
                  (o.title ? o.title + ' · ' : '') + String(o.id).slice(-6)
                )))
            )
          : h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-state-warn-primary)', marginBottom: 6 } }, t('noSession')),

        h(Card, { title: t('stage'), note: t('count', { n: rows.length }) },
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' } },
            ['hour', 'day', 'all'].map(s => h('button', { key: s, type: 'button', style: seg(s), onClick: () => pickStage(s) }, t('stages.' + s))),
            h('button', { type: 'button', style: { marginLeft: 'auto', fontSize: 10, cursor: 'pointer', border: 'none', background: 'none', color: 'var(--dsw-alias-brand-primary)' }, onClick: () => { setNow(Date.now()); setTick(v => v + 1); } }, t('refresh'))
          ),
          hourInfo && hourInfo.hours > 0
            ? h('div', { style: { marginTop: 7, fontSize: 10, color: 'var(--dsw-alias-label-secondary)' } },
                t('hourInfo', { h: hourInfo.hours, d: fmtDur(hourInfo.elapsedMs) }))
            : null
        ),

        h(Card, { title: t('summary') },
          rows.length === 0
            ? h('div', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t('noData'))
            : h('div', null,
                facts.map((f, i) => h('div', { key: i, style: { marginBottom: 3, color: 'var(--dsw-alias-label-secondary)' } }, h('span', { style: { color: 'var(--dsw-alias-brand-primary)' } }, '•'), ' ' + f)),
                h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-label-dimmed)', marginTop: 6 } }, t('derived'))
              )
        ),

        h(StatusCard, { status: remote.status, t }),
        h(MistakeCard, { list: remote.mistakes, t }),

        h(Card, {
          title: t('radar'),
          note: rows.length ? t('grade.title') : null,
          action: h('button', {
            type: 'button',
            onClick: () => setShowRule(v => !v),
            style: {
              fontSize: 10, fontWeight: 600, cursor: 'pointer',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 999, padding: '2px 9px',
              background: showRule ? 'linear-gradient(90deg,#2563eb,#7c3aed)' : 'var(--dsw-alias-bg-layer-2)',
              color: showRule ? '#fff' : 'var(--dsw-alias-label-secondary)'
            }
          }, showRule ? t('rule.hide') : t('rule.show'))
        },
          rows.length === 0
            ? h('div', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t('noData'))
            : h('div', null,
                h('div', { style: { display: 'flex', justifyContent: 'center' } }, h(Radar, { axes: scored.axes, t })),
                h('div', { style: { display: 'flex', justifyContent: 'center', marginTop: 8 } },
                  h(GradeBadge, { axes: scored.axes, t, size: 52, showLabel: true })
                )
              ),
          showRule ? h(RulePanel, { t }) : null
        ),

        h(Card, { title: t('advice') },
          rows.length === 0
            ? h('div', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t('noData'))
            : h('div', null,
                h('p', { style: { margin: '0 0 8px', color: 'var(--dsw-alias-label-secondary)' } }, factLines(scored, t).slice(-1)[0]),
                ...advises.map((a, i) => h('div', { key: i, style: { marginBottom: 4, color: 'var(--dsw-alias-label-secondary)' } }, h('span', { style: { color: 'var(--dsw-alias-brand-primary)' } }, '→'), ' ' + t('advise.' + a.key, a.vars)))
              )
        ),

        h(Card, {
          title: t('recordResult'),
          note: t('count', { n: recFiltered.length }),
          action: h('button', { type: 'button', style: { fontSize: 10, cursor: 'pointer', border: 'none', background: 'none', color: 'var(--dsw-alias-brand-primary)' }, onClick: clear }, t('clear'))
        },
          // Filter row: 全部 / 高风险 / 失败 with live counts.
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 } },
            [
              { k: 'all', label: t('recFilters.all'), n: recCounts.all, color: '#2563eb' },
              { k: 'high', label: t('recFilters.high'), n: recCounts.high, color: '#d97706' },
              { k: 'fail', label: t('recFilters.fail'), n: recCounts.fail, color: '#dc2626' }
            ].map(f => h('button', {
              key: f.k,
              type: 'button',
              onClick: () => { setRecFilter(f.k); setExpanded(false); },
              style: {
                fontSize: 10, fontWeight: 600, cursor: 'pointer',
                border: '1px solid ' + (recFilter === f.k ? 'transparent' : 'var(--dsw-alias-border-l1)'),
                borderRadius: 999, padding: '2px 9px',
                background: recFilter === f.k ? f.color : 'var(--dsw-alias-bg-layer-2)',
                color: recFilter === f.k ? '#fff' : 'var(--dsw-alias-label-secondary)'
              }
            }, f.label + ' ' + f.n)),
            // View toggle sits at the right edge of the same row.
            h('span', { style: { marginLeft: 'auto', display: 'inline-flex', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 999, overflow: 'hidden' } },
              [['list', t('recView.list')], ['group', t('recView.group')]].map(([k, label]) => h('button', {
                key: k,
                type: 'button',
                onClick: () => setRecView(k),
                style: {
                  fontSize: 10, fontWeight: 600, cursor: 'pointer', border: 'none',
                  padding: '2px 8px',
                  background: recView === k ? 'var(--dsw-alias-button-primary-fill)' : 'transparent',
                  color: recView === k ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-tertiary)'
                }
              }, label))
            )
          ),
          recFiltered.length === 0
            ? h('div', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, t('empty'))
            : recView === 'group'
              ? h('div', null,
                  recGroups.map(g => {
                    const open = openGroups[g.kind.key] !== false;
                    return h('div', { key: g.kind.key, style: { borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 5, marginTop: 5 } },
                      h('button', {
                        type: 'button',
                        onClick: () => setOpenGroups(p => ({ ...p, [g.kind.key]: !open })),
                        style: {
                          width: '100%', display: 'flex', alignItems: 'center', gap: 6,
                          border: 'none', background: 'none', cursor: 'pointer', padding: 0, marginBottom: open ? 5 : 0
                        }
                      },
                        h('span', { style: { fontSize: 9, color: 'var(--dsw-alias-label-tertiary)' } }, open ? '▾' : '▸'),
                        h(ToolChip, { name: g.rows[0].what, t, small: true }),
                        h('span', { style: { fontSize: 10, color: 'var(--dsw-alias-label-tertiary)', marginLeft: 'auto' } }, String(g.rows.length))
                      ),
                      open ? g.rows.slice(0, expanded ? g.rows.length : LIST_PAGE).map(r => h(RecRow, { key: r.key, r, t })) : null,
                      open && g.rows.length > LIST_PAGE
                        ? h('button', {
                            type: 'button',
                            style: { marginTop: 4, fontSize: 9.5, cursor: 'pointer', border: 'none', background: 'none', color: 'var(--dsw-alias-brand-primary)' },
                            onClick: () => setExpanded(v => !v)
                          }, expanded ? t('showLess') : t('showAll', { n: g.rows.length }))
                        : null
                    );
                  })
                )
              : h('div', null,
                  recFiltered.slice().reverse().slice(0, expanded ? recFiltered.length : LIST_PAGE).map(r => h(RecRow, { key: r.key, r, t })),
                  recFiltered.length > LIST_PAGE ? h('button', {
                    type: 'button',
                    style: { marginTop: 6, fontSize: 10, cursor: 'pointer', border: 'none', background: 'none', color: 'var(--dsw-alias-brand-primary)' },
                    onClick: () => setExpanded(v => !v)
                  }, expanded ? t('showLess') : t('showAll', { n: recFiltered.length })) : null
                )
        ),

        h('div', { style: { fontSize: 10, color: 'var(--dsw-alias-label-dimmed)', marginTop: 4 } }, t('sourceHint'))
      );
    }

    /* ------------------------------------------------------------------- icon */
    // sidebar.panellist renders an icon per row and passes only `size`.
    // The panel body lives in the root-scoped `main` keyed slot (see README):
    // "The same id addresses the component registered in the layout's
    // root-scoped main keyed slot; selecting a missing main entry throws."
    function Icon(props) {
      const size = typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16',
        'aria-hidden': true,
        style: { display: 'block', pointerEvents: 'none' }
      },
        h('polygon', { points: '8,1.6 14.4,5.2 14.4,10.8 8,14.4 1.6,10.8 1.6,5.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeOpacity: 0.55 }),
        h('polygon', { points: '8,4.4 11.9,6.6 10.5,11 5.7,11.4 4.1,7', fill: 'currentColor', fillOpacity: 0.35, stroke: 'currentColor', strokeWidth: 1 })
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 1) Panel body in the layout's root-scoped `main` slot, keyed by the
        //    same id the sidebar row uses.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: ID,
          locale: I18N
        }, (props) => h(Panel, { ...(props || {}), ctx })));

        // 2) Sidebar row: icon + label. Registration is disposed with the
        //    owning declaration, so no manual disposer is added.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: ID,
          order: 60,
          label: () => I18N.zh.title,
          locale: I18N
        }, (props) => h(Icon, props || {})));

        // 3) Floating widget in the shell overlay (same seat family as the pet
        //    and the market announcement): always shows the latest operation's
        //    five-axis radar without opening the sidebar panel.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: ID + '-widget',
          order: 60,
          locale: I18N
        }, () => h(Widget, { ctx })));
      }
    };
  }
});
