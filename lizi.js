/** @type {import('../venera-configs-main/_venera_.js')} */

/**
 * 栗子漫画（Venera 源）
 *
 * 原理：栗子漫画的图片 CDN 完全开放，章节封面路径本身就是正文目录。
 *   章节 cover = $jp$/3/26824/492177/1.jpg
 *   正文图片   = https://media.imgo.buzz/3/26824/492177/<页码>.jpg
 * 所以不需要过 App 的「阅读时间」闸门，直接拼图即可无限看。
 *
 * 搜索 / 首页 / 详情 走官方 API（匿名即可），签名 = md5(密钥 + 纯路径 + 秒级时间戳)。
 */
class Lizi extends ComicSource {
  name = "栗子漫画";
  key = "lizi";
  version = "1.0.0";
  minAppVersion = "1.0.0";
  url = "";

  static SECRET = "q2sIObYXCp2uBZgCNBlY93J3z67hK0wS";
  static API = "https://mh.lizimh.net";
  static PIC = "https://media.imgo.buzz";
  static API_UA = "Dart/3.5 (dart:io)";
  static IMG_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

  static strip(p) {
    return String(p || "").replace(/^\$jp\$(cf)?/, "");
  }

  static picUrl(p) {
    let s = Lizi.strip(p);
    if (!s) return "";
    if (/^https?:\/\//.test(s)) return s;
    return Lizi.PIC + s;
  }

  static async api(path, query) {
    let t = String(Math.floor(Date.now() / 1000));
    let sig = Convert.hexEncode(
      Convert.md5(Convert.encodeUtf8(Lizi.SECRET + path + t))
    );
    let url =
      Lizi.API + path + (query || "") + (query ? "&" : "?") + "lzsign=" + sig + "&t=" + t;
    let res = await Network.get(url, {
      "User-Agent": Lizi.API_UA,
      Accept: "application/json",
    });
    if (res.status !== 200) throw `HTTP ${res.status}`;
    return JSON.parse(res.body);
  }

  static comicFrom(o) {
    return new Comic({
      id: String(o.id),
      title: o.name || "",
      cover: Lizi.picUrl(o.picY || o.picX || ""),
      description: o.content || "",
      tags: String(o.tags || o.class || "")
        .split(/[,，\/]/)
        .filter((x) => !!x),
      stars: o.score ? Number(o.score) : undefined,
    });
  }

  static async scanPages(dir, ext, maxPage, batch) {
    maxPage = maxPage || 220;
    batch = batch || 20;
    let found = [];
    for (let start = 1; start <= maxPage; start += batch) {
      let jobs = [];
      for (let i = start; i < start + batch && i <= maxPage; i++) {
        jobs.push(
          (async () => {
            try {
              let r = await Network.get(`${Lizi.PIC}${dir}/${i}.${ext}`, {
                "User-Agent": Lizi.IMG_UA,
                Range: "bytes=0-0",
              });
              if (r.status === 200 || r.status === 206) return i;
            } catch (e) {}
            return -1;
          })()
        );
      }
      let res = await Promise.all(jobs);
      let hit = res.filter((n) => n > 0);
      if (hit.length === 0) break;
      found = found.concat(hit);
    }
    return found.sort((a, b) => a - b);
  }

  search = {
    load: async (keyword, options, page) => {
      let p = page || 1;
      let d = await Lizi.api(
        "/app/api/search/full",
        "?q=" + encodeURIComponent(keyword) + "&page=" + p
      );
      let list = (d.data && d.data.search_full) || [];
      return {
        comics: list.filter((o) => o && o.id).map(Lizi.comicFrom),
        maxPage: list.length >= 20 ? p + 1 : p,
      };
    },
    optionList: [],
  };

  explore = [
    {
      title: "推荐",
      type: "multiPageComicList",
      load: async (page) => {
        let p = page || 1;
        if (p === 1) {
          let d = await Lizi.api("/app/api/home/data");
          let groups = (d.data && d.data.home_content_list) || [];
          let comics = [];
          for (let g of groups) {
            for (let o of g.comic_list || []) {
              if (o && o.id) comics.push(Lizi.comicFrom(o));
            }
          }
          return { comics, maxPage: 1 };
        }
        let d = await Lizi.api("/app/api/rank/list", "?type=1&page=" + (p - 1));
        let groups = (d.data && d.data.rank_list) || [];
        let comics = [];
        for (let g of groups) {
          for (let o of g.comic_list || []) {
            if (o && o.id) comics.push(Lizi.comicFrom(o));
          }
        }
        return { comics, maxPage: p };
      },
    },
  ];

  comic = {
    loadInfo: async (id) => {
      let d = await Lizi.api("/app/api/v2/detail/" + id);
      let c = (d.data && d.data.data) || d.data || d;
      let chapters = new Map();
      for (let ch of c.chapters || []) {
        if (ch && ch.id != null) {
          chapters.set(String(ch.id), ch.name || String(ch.id));
        }
      }
      return new ComicDetails({
        title: c.name || String(id),
        cover: Lizi.picUrl(c.picY || c.picX || ""),
        description: c.content || "",
        subtitle: c.author || "",
        tags: { 作者: c.author ? [c.author] : [] },
        chapters,
      });
    },

    loadEp: async (comicId, epId) => {
      let d = await Lizi.api("/app/api/v2/detail/" + comicId);
      let c = (d.data && d.data.data) || d.data || d;
      let ch = (c.chapters || []).find((x) => String(x.id) === String(epId));
      if (!ch || !ch.cover) throw "该章节没有封面信息，无法推导图片目录";
      let p = Lizi.strip(ch.cover);
      let dir = p.replace(/\/[^/]+$/, "");
      let m = p.match(/\.([A-Za-z0-9]{2,5})$/);
      let ext = m ? m[1] : "jpg";
      if (!dir) throw "封面路径异常";
      let pages = await Lizi.scanPages(dir, ext);
      if (pages.length === 0) throw "没有扫描到图片";
      return {
        images: pages.map((n) => `${Lizi.PIC}${dir}/${n}.${ext}`),
      };
    },

    onImageLoad: (url, comicId, epId) => {
      return {
        headers: {
          "User-Agent": Lizi.IMG_UA,
          Referer: "https://mh.lizimh.net/",
        },
      };
    },
  };
}
