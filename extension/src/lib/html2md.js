// HTML (an Odoo html field as rendered on screen) -> Markdown.
// Works on a detached clone: nothing is executed, nothing is fetched, the page is not modified.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});

  O2C.htmlToMarkdown = function (input, options) {
    const opts = options || {};
    const maxLength = opts.maxLength || 200000;
    let container;
    if (typeof input === 'string') {
      // DOMParser builds an inert document: scripts do not run, images are not loaded.
      container = new DOMParser().parseFromString('<body>' + input + '</body>', 'text/html').body;
    } else if (input && input.nodeType === 1) {
      container = input.cloneNode(true);
    } else {
      return '';
    }
    container
      .querySelectorAll(
        'script, style, noscript, template, iframe, object, embed, svg, button, .o_we_toolbar, ' +
          '.oe-toolbar, .o_powerbox, .oe-powerbox-wrapper, [contenteditable="false"].o_placeholder'
      )
      .forEach(function (el) {
        el.remove();
      });

    const out = convertChildren(container, { listDepth: 0, inPre: false, inTable: false });
    let markdown = out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (markdown.length > maxLength) {
      markdown =
        markdown.slice(0, maxLength) +
        '\n\n[... texte coupé : ' +
        (markdown.length - maxLength) +
        ' caractères non repris]';
    }
    return markdown;
  };

  function inlineText(text, ctx) {
    if (ctx.inPre) return text;
    return text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[ \t\r\n\u00A0]+/g, ' ');
  }

  function convertChildren(node, ctx) {
    let result = '';
    node.childNodes.forEach(function (child) {
      result += convertNode(child, ctx);
    });
    return result;
  }

  function wrapInline(content, marker) {
    const trimmed = content.trim();
    if (!trimmed) return content;
    const lead = content.match(/^\s*/)[0];
    const tail = content.match(/\s*$/)[0];
    return lead + marker + trimmed + marker + tail;
  }

  function convertNode(node, ctx) {
    if (node.nodeType === 3) return inlineText(node.nodeValue || '', ctx);
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    switch (tag) {
      case 'br':
        return ctx.inTable ? ' ' : '  \n';
      case 'hr':
        return '\n\n---\n\n';
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const text = convertChildren(node, ctx).replace(/\s+/g, ' ').trim();
        if (!text) return '\n';
        return '\n\n' + '#'.repeat(parseInt(tag[1], 10)) + ' ' + text + '\n\n';
      }
      case 'p':
      case 'div':
      case 'section':
      case 'article':
      case 'header':
      case 'footer':
      case 'blockquote': {
        const inner = convertChildren(node, ctx);
        if (ctx.inTable) return inner + ' ';
        if (!inner.trim()) return '\n';
        if (tag === 'blockquote') {
          return (
            '\n\n' +
            inner
              .trim()
              .split('\n')
              .map(function (line) {
                return '> ' + line;
              })
              .join('\n') +
            '\n\n'
          );
        }
        return '\n\n' + inner.trim() + '\n\n';
      }
      case 'strong':
      case 'b':
        return wrapInline(convertChildren(node, ctx), '**');
      case 'em':
      case 'i':
        if (node.classList && (node.classList.contains('fa') || /\bfa-/.test(node.className))) return '';
        return wrapInline(convertChildren(node, ctx), '*');
      case 's':
      case 'del':
      case 'strike':
        return wrapInline(convertChildren(node, ctx), '~~');
      case 'code':
        if (ctx.inPre) return node.textContent;
        return '`' + node.textContent.replace(/`/g, "'") + '`';
      case 'pre':
        return '\n\n```\n' + node.textContent.replace(/```/g, "'''").trim() + '\n```\n\n';
      case 'a': {
        const text = convertChildren(node, ctx).trim();
        const href = (node.getAttribute('href') || '').trim();
        if (!href || /^(javascript|data|vbscript):/i.test(href) || href === '#') return text;
        if (!text || text === href) return '<' + href + '>';
        return '[' + text.replace(/[\[\]]/g, '') + '](' + href.replace(/\)/g, '%29') + ')';
      }
      case 'img': {
        const src = (node.getAttribute('src') || '').trim();
        const alt = (node.getAttribute('alt') || '').trim();
        if (!src || /^data:/i.test(src)) return alt ? '[image : ' + alt + ']' : '[image]';
        return '![' + alt.replace(/[\[\]]/g, '') + '](' + src.replace(/\)/g, '%29') + ')';
      }
      case 'ul':
      case 'ol':
        return convertList(node, ctx, tag === 'ol');
      case 'li':
        // A <li> outside of a list: treat as a bullet.
        return '\n- ' + convertChildren(node, ctx).trim() + '\n';
      case 'table':
        return convertTable(node, ctx);
      case 'font':
      case 'span':
      case 'u':
      case 'small':
      case 'sub':
      case 'sup':
      case 'mark':
      case 'label':
        return convertChildren(node, ctx);
      default:
        return convertChildren(node, ctx);
    }
  }

  function convertList(list, ctx, ordered) {
    const depth = ctx.listDepth;
    const indent = '  '.repeat(depth);
    let index = parseInt(list.getAttribute('start') || '1', 10) || 1;
    const isChecklist = list.classList && list.classList.contains('o_checklist');
    let result = depth === 0 ? '\n\n' : '';
    Array.prototype.forEach.call(list.children, function (item) {
      const itemTag = item.tagName.toLowerCase();
      if (itemTag === 'ul' || itemTag === 'ol') {
        result += convertList(item, Object.assign({}, ctx, { listDepth: depth + 1 }), itemTag === 'ol');
        return;
      }
      if (itemTag !== 'li') {
        const text = convertNode(item, ctx).trim();
        if (text) result += indent + text + '\n';
        return;
      }
      // Odoo wraps nested lists in <li class="oe-nested">: no bullet of its own.
      if (item.classList.contains('oe-nested')) {
        result += convertChildren(item, Object.assign({}, ctx, { listDepth: depth + 1 }));
        return;
      }
      let marker = ordered ? index++ + '.' : '-';
      if (isChecklist) marker = item.classList.contains('o_checked') ? '- [x]' : '- [ ]';
      let text = '';
      let nested = '';
      item.childNodes.forEach(function (child) {
        if (child.nodeType === 1 && /^(ul|ol)$/i.test(child.tagName)) {
          nested += convertList(child, Object.assign({}, ctx, { listDepth: depth + 1 }), /^ol$/i.test(child.tagName));
        } else {
          text += convertNode(child, Object.assign({}, ctx, { listDepth: depth + 1 }));
        }
      });
      text = text.replace(/\n{2,}/g, '\n').trim().replace(/\n/g, '\n' + indent + '  ');
      result += indent + marker + ' ' + text + '\n' + nested;
    });
    return result + (depth === 0 ? '\n' : '');
  }

  function cellText(cell, ctx) {
    return convertChildren(cell, Object.assign({}, ctx, { inTable: true }))
      .replace(/\s+/g, ' ')
      .replace(/\|/g, '\\|')
      .trim();
  }

  function convertTable(table, ctx) {
    const rows = [];
    table.querySelectorAll('tr').forEach(function (tr) {
      // Skip rows of nested tables: they are rendered inside their own cell.
      if (tr.closest('table') !== table) return;
      const cells = [];
      Array.prototype.forEach.call(tr.children, function (cell) {
        if (!/^(td|th)$/i.test(cell.tagName)) return;
        const text = cellText(cell, ctx);
        const span = Math.min(parseInt(cell.getAttribute('colspan') || '1', 10) || 1, 20);
        cells.push(text);
        for (let i = 1; i < span; i++) cells.push('');
      });
      if (cells.length) rows.push(cells);
    });
    if (!rows.length) return '';
    const width = Math.max.apply(
      null,
      rows.map(function (r) {
        return r.length;
      })
    );
    const pad = function (r) {
      while (r.length < width) r.push('');
      return r;
    };
    const lines = [];
    lines.push('| ' + pad(rows[0]).join(' | ') + ' |');
    lines.push('|' + ' --- |'.repeat(width));
    rows.slice(1).forEach(function (r) {
      lines.push('| ' + pad(r).join(' | ') + ' |');
    });
    return '\n\n' + lines.join('\n') + '\n\n';
  }
})(globalThis);
