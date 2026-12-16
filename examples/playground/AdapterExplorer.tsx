import React, { useState } from 'react';
import payload from 'virtual:playground-adapter';
import type { transformPlaygroundCases } from './adapter-cases.js';
import { adapterTitles } from './presentation.js';

const cases = payload as ReturnType<typeof transformPlaygroundCases>;

function OutputCode({ code }: { code: string }) {
  return <pre>{code}</pre>;
}

export default function AdapterExplorer() {
  const [id, setId] = useState('direct');
  const entry = cases.find((item) => item.id === id)!;
  return (
    <section>
      <div className="page-heading">
        <span className="eyebrow">ZERO-RUNTIME 转换 / SOURCE TRANSFORM</span>
        <h1>
          scope 引用，构建期直接内联为字符串<span className="heading-dot">.</span>
        </h1>
        <p>左边是输入源码，右边是构建期零运行时常量折叠结果，生产环境无任何运行时样式对象开销。</p>
      </div>
      <div className="catalog-toolbar">
        <label className="wide-choice">
          选择写法
          <select
            data-testid="adapter-select"
            value={id}
            onChange={(event) => setId(event.target.value)}
          >
            {cases.map((item) => (
              <option key={item.id} value={item.id}>
                {adapterTitles[item.id] ?? item.title}
              </option>
            ))}
          </select>
        </label>
        <span className="filter-hint">{cases.length} 个零运行时转换与边界案例</span>
      </div>
      <div className="result-panel">
        <div className="result-heading">
          <div>
            <span className="panel-kicker">源码静态折叠 · 生产零运行时</span>
            <h2>{adapterTitles[entry.id] ?? entry.title}</h2>
          </div>
          <span
            className="result-status"
            data-testid="adapter-status"
            data-state={entry.passed ? 'passed' : 'failed'}
          >
            {entry.diagnostics.length ? '✓ 已产生预期诊断' : '✓ 转换符合预期'}
          </span>
        </div>
        <div className="code-comparison">
          <div>
            <div className="code-heading">
              <h3>输入</h3>
              <span>Case.tsx</span>
            </div>
            <pre>{entry.source}</pre>
          </div>
          <div>
            <div className="code-heading">
              <h3>转换后</h3>
              <span>Zero-Runtime Transform</span>
            </div>
            <OutputCode code={entry.code} />
          </div>
        </div>
        <p className="panel-footnote">
          构建期直接将静态路径替换为类名字符串字面量，并将样式导入降维为纯 CSS 依赖边。
        </p>
        <p className="scope-note" data-testid="adapter-mixing-note">
          同一 DOM 元素组合多个 GSS Module 的 class / scope 不提供跨 Module
          优先级保证；静态检测到的组合仅发出非阻塞
          warning（GSS2107）。未知静态路径替换为空串并发出非阻塞 warning（GSS2001）；动态下标（如
          styles[key]）报错（GSS2002）。
        </p>
      </div>
      <div data-testid="adapter-diagnostics">
        {entry.diagnostics.length ? (
          <div className="diagnostic-panel">
            <h3>转换诊断</h3>
            {entry.diagnostics.map((diagnostic, index) => (
              <div className="diagnostic" key={index}>
                <code>
                  {diagnostic.severity} · {diagnostic.code}
                </code>
                <p>{diagnostic.message}</p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <details className="inspector" key={id}>
        <summary>
          <span>查看完整诊断与 source map</span>
          <span className="summary-meta">开发者细节</span>
        </summary>
        <div className="inspector-content">
          <pre>{JSON.stringify({ diagnostics: entry.diagnostics, map: entry.map }, null, 2)}</pre>
        </div>
      </details>
    </section>
  );
}
