/* 互动模块：CloudBase PG 模式（PostgreSQL）读写点赞与留言
 * 使用 JS SDK v3 的 rdb() 关系型接口；未配置 cloudEnv 时静默降级。
 */
(function (global) {
  'use strict';
  var C = global.SITE_CONFIG || {};
  var SDK_URL = 'https://static.cloudbase.net/cloudbase-js-sdk/3.11.2/cloudbase.full.js';
  var LIKES = 'work_likes';
  var COMMENTS = 'work_comments';
  var VISITOR_KEY = 'clubworks_visitor';
  var db = null;
  var loading = null;

  function configured() { return !!(C.cloudEnv && String(C.cloudEnv).trim()); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function visitorId() {
    var v = '';
    try { v = localStorage.getItem(VISITOR_KEY) || ''; } catch (e) {}
    if (!v) {
      v = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(VISITOR_KEY, v); } catch (e) {}
    }
    return v;
  }

  // 动态加载官方 SDK：仅在已配置时加载，避免未配置时拖慢页面
  function loadSdk(cb) {
    if (global.cloudbase && global.cloudbase.init) { cb(null); return; }
    if (loading) { loading.push(cb); return; }
    loading = [cb];
    var s = document.createElement('script');
    s.src = SDK_URL;
    s.onload = function () {
      var list = loading; loading = null;
      if (global.cloudbase && global.cloudbase.init) list.forEach(function (f) { f(null); });
      else list.forEach(function (f) { f(new Error('CloudBase SDK 未正确加载')); });
    };
    s.onerror = function () {
      var list = loading; loading = null;
      list.forEach(function (f) { f(new Error('CloudBase SDK 加载失败，请检查网络')); });
    };
    document.head.appendChild(s);
  }

  function getInstance(cb) {
    if (!configured()) { cb(new Error('互动功能尚未配置')); return; }
    if (db) { cb(null, db); return; }
    loadSdk(function (err) {
      if (err) { cb(err); return; }
      try {
        var opt = { env: String(C.cloudEnv).trim(), region: C.cloudRegion || 'ap-shanghai' };
        if (C.cloudKey && String(C.cloudKey).trim()) opt.accessKey = String(C.cloudKey).trim();
        var app = global.cloudbase.init(opt);
        db = app.rdb();
        cb(null, db);
      } catch (e) { cb(e); }
    });
  }

  function errMsg(r, fallback) {
    if (r && r.error) return new Error(r.error.message || fallback);
    return null;
  }

  // 一次性取回全部点赞与留言（规模小，前端聚合，减少请求）
  function loadAll(cb) {
    getInstance(function (err, d) {
      if (err) { cb(err); return; }
      var likes = [], comments = [];
      d.from(LIKES).select('*').then(function (r) {
        var e = errMsg(r, '读取点赞失败'); if (e) throw e;
        likes = r.data || [];
        return d.from(COMMENTS).select('*');
      }).then(function (r) {
        var e = errMsg(r, '读取留言失败'); if (e) throw e;
        comments = r.data || [];
        comments.sort(function (a, b) { return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0); });
        cb(null, { likes: likes, comments: comments });
      }).catch(function (e) { cb(e); });
    });
  }

  // 按作品聚合：{ [workId]: { likes: n, comments: n, liked: bool } }
  function stats(all) {
    var out = {};
    var me = visitorId();
    (all.likes || []).forEach(function (x) {
      var k = x.workId;
      if (!k) return;
      if (!out[k]) out[k] = { likes: 0, comments: 0, liked: false };
      out[k].likes++;
      if (x.visitorId === me) out[k].liked = true;
    });
    (all.comments || []).forEach(function (x) {
      var k = x.workId;
      if (!k) return;
      if (!out[k]) out[k] = { likes: 0, comments: 0, liked: false };
      out[k].comments++;
    });
    return out;
  }

  // 点赞 / 取消点赞（同一访客对同一作品仅一条记录）
  function toggleLike(workId, studentId, cb) {
    getInstance(function (err, d) {
      if (err) { cb(err); return; }
      var me = visitorId();
      d.from(LIKES).select('id').eq('workId', workId).eq('visitorId', me).then(function (r) {
        var e = errMsg(r, '查询点赞失败'); if (e) throw e;
        var rows = r.data || [];
        if (rows.length) {
          return d.from(LIKES).delete().eq('id', rows[0].id).then(function (r2) {
            var e2 = errMsg(r2, '取消点赞失败'); if (e2) throw e2;
            return false;
          });
        }
        return d.from(LIKES).insert({
          workId: workId, studentId: studentId || '', visitorId: me, createdAt: Date.now()
        }).then(function (r2) {
          var e2 = errMsg(r2, '点赞失败'); if (e2) throw e2;
          return true;
        });
      }).then(function (liked) { cb(null, liked); }).catch(function (e) { cb(e); });
    });
  }

  function addComment(workId, studentId, nickname, content, cb) {
    getInstance(function (err, d) {
      if (err) { cb(err); return; }
      d.from(COMMENTS).insert({
        workId: workId, studentId: studentId || '',
        nickname: String(nickname || '同学').slice(0, 20),
        content: String(content || '').slice(0, 300),
        createdAt: Date.now()
      }).then(function (r) {
        var e = errMsg(r, '留言失败'); if (e) throw e;
        cb(null);
      }).catch(function (e) { cb(e); });
    });
  }

  function timeText(ts) {
    var n = Number(ts) || 0;
    if (!n) return '';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '';
    function p(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  global.CWSocial = {
    configured: configured,
    visitorId: visitorId,
    esc: esc,
    timeText: timeText,
    loadAll: loadAll,
    stats: stats,
    toggleLike: toggleLike,
    addComment: addComment,
    collections: { likes: LIKES, comments: COMMENTS }
  };
})(window);
