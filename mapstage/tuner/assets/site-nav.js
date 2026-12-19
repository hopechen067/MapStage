/**
 * Studio chrome nav. Browser: window.AntiqueSiteNav
 * Studio 部署在官网 /studio/ 下，站点链接用 ../
 */
(function (root) {
  'use strict';

  var LINKS = [
    { page: 'home', label: '首页', href: '../' },
    { page: 'docs', label: '文档', href: '../docs/' },
    { page: 'examples', label: '示例', href: '../examples/' },
    { page: 'studio', label: '调参台', href: 'index.html' },
    { page: 'roadmap', label: '路线图', href: '../docs/?p=roadmap' },
  ];

  function fillLinks(host, page) {
    LINKS.forEach(function (item) {
      var a = document.createElement('a');
      a.className = 'nav-link' + (item.page === page ? ' is-active' : '');
      a.href = item.href;
      a.textContent = item.label;
      if (item.page === page) a.setAttribute('aria-current', 'page');
      host.appendChild(a);
    });
  }

  function mount(el, opts) {
    opts = opts || {};
    var page = opts.page || '';
    if (!el) return;
    el.innerHTML = '';
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'nav') {
      el.setAttribute('aria-label', '主导航');
      fillLinks(el, page);
    } else {
      var nav = document.createElement('nav');
      nav.setAttribute('aria-label', '主导航');
      fillLinks(nav, page);
      el.appendChild(nav);
    }
  }

  root.AntiqueSiteNav = {
    LINKS: LINKS,
    mount: mount,
  };
})(typeof window !== 'undefined' ? window : this);
