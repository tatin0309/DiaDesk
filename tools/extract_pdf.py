#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
DiaDesk 全時刻表PDF解析・実運用データ生成プログラム (tools/extract_pdf.py)
Author: 岩手県交通一関営業所 高橋伸也

特徴:
  - pdfplumber の表構造抽出をベースに、一関・千厩・大船渡管内の全13PDFレイアウトに対応
    1. 標準「停留所×便」マトリクス型（往路・復路2表 / 平日・土日祝4表 / 複数ページ）
    2. 駅時刻表型（w.pdf: 一関営業所・一関駅線の「時×分」形式）
  - PDF特有のエッジケースを自動補正:
    * 系統番号の結合セル展開（例: '10 10 11 10' + 空セル群）
    * 停留所名と1便目時刻の同居セル分離（例: '関ヶ丘 7:15' + 右隣空セル）
    * 停留所名の表記揺れ正規化（半角カナ・括弧のりば表記の分離・統合）
    * 注釈記号（●, ★, ▲, ※, 休校日）の自動フラグ化
  - 自動検算エンジン:
    * 時刻の逆転・異常ジャンプ・空便・読みがな未設定を全件検査し、検算サマリーを出力

使い方:
  # ドラフト出力（安全確認用）
  python tools/extract_pdf.py
  # 実運用データ（data/timetable.json）へ直接ビルド
  python tools/extract_pdf.py --out-json data/timetable.json
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import pdfplumber  # type: ignore
except ImportError:
    print("[ERROR] pdfplumber が必要です。'pip install pdfplumber' を実行してください。", file=sys.stderr)
    sys.exit(1)


# ==============================================================================
# 定数・正規化ルール・主要停留所マスター（ID統一・読みがな・ハブ設定）
# ==============================================================================

# 乗り換え拠点（is_hub = True）にする主要停留所名
HUB_STOP_NAMES = {
    "一関駅前",
    "山目駅前",
    "平泉駅前",
    "厳美渓",
    "一関営業所",
    "一関市役所前",
    "磐井・南光病院",
    "千厩バスターミナル",
    "千厩病院前",
    "気仙沼駅前",
    "陸前高田駅",
    "大船渡営業所",
    "薄衣",
}

# 表記揺れ統一マップ（NFKC正規化後に適用）
STOP_ALIAS_MAP: Dict[str, str] = {
    "関が丘": "関ヶ丘",
    "一関駅": "一関駅前",
    "一関駅前⑦": "一関駅前",
    "磐井・南光病院前": "磐井・南光病院",
    "磐井・南光病院【発】": "磐井・南光病院",
    "磐井・南光病院【着】": "磐井・南光病院",
    "新月パーキング(発)": "新月パーキング",
    "新月パーキング(着)": "新月パーキング",
    "イオン一関前": "イオン一関",
    "塚(骨寺村荘園交流館前": "塚(骨寺村荘園交流館前)",
    "巻が渕": "巻ヶ淵",
}

# よく使われる停留所の正規ID・ひらがな読み辞書（外部辞書 tools/stop_dictionary.json で上書き拡張可能）
BUILTIN_STOP_DICT: Dict[str, Dict[str, str]] = {
    "一関駅前": {"id": "ichinoseki_sta", "kana": "いちのせきえきまえ"},
    "一関駅口": {"id": "ichinoseki_ekiguchi", "kana": "いちのせきえきぐち"},
    "一関駅東口": {"id": "ichinoseki_higashiguchi", "kana": "いちのせきえきひがしぐち"},
    "一関営業所": {"id": "ichinoseki_depot", "kana": "いちのせきえいぎょうしょ"},
    "一関市役所前": {"id": "ichinoseki_cityhall", "kana": "いちのせきしやくしょまえ"},
    "一関一高前": {"id": "ichinoseki_ichiko", "kana": "いちのせきいちこうまえ"},
    "一関二高前": {"id": "ichinoseki_niko", "kana": "いちのせきにこうまえ"},
    "一関清明支援学校": {"id": "ichinoseki_seimei", "kana": "いちのせきせいめいしえんがっこう"},
    "一関市総合体育館": {"id": "ichinoseki_gym", "kana": "いちのせきしそうごうたいいくかん"},
    "大町通り": {"id": "omachi_dori", "kana": "おおまちどおり"},
    "大町角": {"id": "omachi_kado", "kana": "おおまちかど"},
    "磐井橋": {"id": "iwai_bashi", "kana": "いわいばし"},
    "竹山": {"id": "takeyama", "kana": "たけやま"},
    "配志和神社前": {"id": "haishiwa_jinja", "kana": "はいしわじんじゃまえ"},
    "山目一丁目": {"id": "yamanome_1", "kana": "やまのめいっちょうめ"},
    "山目駅前": {"id": "yamanome_sta", "kana": "やまのめえきまえ"},
    "中里市民センター前": {"id": "nakasato_center", "kana": "なかさとしみんせんたーまえ"},
    "毛越寺": {"id": "motsuji", "kana": "もうつうじ"},
    "平泉駅前": {"id": "hiraizumi_sta", "kana": "ひらいずみえきまえ"},
    "中尊寺": {"id": "chusonji", "kana": "ちゅうそんじ"},
    "瀬原": {"id": "sehara", "kana": "せはら"},
    "衣川橋": {"id": "koromogawa_bashi", "kana": "ころもがわばし"},
    "磐井・南光病院": {"id": "iwai_nankou_hosp", "kana": "いわいなんこうびょういん"},
    "県立高等看護学院前": {"id": "kango_gakuin", "kana": "けんりつこうとうかんごがくいんまえ"},
    "三の関": {"id": "sannoseki", "kana": "さんのせき"},
    "イオン一関": {"id": "aeon_ichinoseki", "kana": "いおんいちのせき"},
    "厳美渓": {"id": "genbikei", "kana": "げんびけい"},
    "厳美小学校入口": {"id": "genbi_shogakko", "kana": "げんびしょうがっこういりぐち"},
    "瑞山": {"id": "mizuyama", "kana": "みずやま"},
    "瑞泉閣前": {"id": "zuisenkaku", "kana": "ずいせんかくまえ"},
    "須川温泉": {"id": "sukawa_onsen", "kana": "すかわおんせん"},
    "渡河点": {"id": "tokaten", "kana": "とかてん"},
    "達谷窟": {"id": "takkoku", "kana": "たっこくのいわや"},
    "千厩バスターミナル": {"id": "senmaya_bt", "kana": "せんまやばすたーみなる"},
    "千厩病院前": {"id": "senmaya_hosp", "kana": "せんまやびょういんまえ"},
    "薄衣": {"id": "usuginu", "kana": "うすぎぬ"},
    "駒場": {"id": "komaba", "kana": "こまば"},
    "南小学校前": {"id": "minami_sho", "kana": "みなみしょうがっこうまえ"},
    "中田市営アパート前": {"id": "nakata_apt", "kana": "なかたしえいあぱーとまえ"},
    "促進住宅前": {"id": "sokushin_jutaku", "kana": "そくしんじゅうたくまえ"},
    "桜町中学校前": {"id": "sakuramachi_chu", "kana": "さくらまちちゅうがっこうまえ"},
    "小沢団地": {"id": "ozawa_danchi", "kana": "おざわだんち"},
    "関ヶ丘": {"id": "sekigaoka", "kana": "せきがおか"},
    "市営アパート3号棟前": {"id": "shiei_apt_3", "kana": "しえいあぱーと3ごうとうまえ"},
    "清水": {"id": "shimizu", "kana": "しみず"},
    "気仙沼駅前": {"id": "kesennuma_sta", "kana": "けせんぬまえきまえ"},
    "陸前高田駅": {"id": "rikuzentakata_sta", "kana": "りくぜんたかたえき"},
    "大船渡営業所": {"id": "ofunato_depot", "kana": "おおふなとえいぎょうしょ"},
    "矢ノ目沢": {"id": "yanomezawa", "kana": "やのめざわ"},
    "和村": {"id": "wamura", "kana": "わむら"},
}

# PDFファイルごとの路線メタ情報（自動推定の精度を補強）
PDF_META_HINTS: Dict[str, Dict[str, Any]] = {
    "33030_ichinoseki-hiraizumi_20251001.pdf": {
        "label": "22 一関平泉線（2025/10/01改正）",
        "route_name": "一関平泉線",
        "default_line_no": "22",
        "calendar": "all",
    },
    "33050_hongou_w_20251001.pdf": {
        "label": "02/03 本郷線 平日（2025/10/01改正）",
        "route_name": "本郷線",
        "default_line_no": "02",
        "calendar": "weekday",
    },
    "33060_hongou_s_20251001.pdf": {
        "label": "03 本郷線 土日祝（2025/10/01改正）",
        "route_name": "本郷線",
        "default_line_no": "03",
        "calendar": "holiday",
    },
    "33100_genbikei-mizuyama_w_20260613.pdf": {
        "label": "10/11/12 厳美渓・瑞山・須川温泉線 平日（2026/06/13改正）",
        "route_name": "厳美渓・瑞山・須川温泉線",
        "default_line_no": "10",
        "calendar": "weekday",
    },
    "33110_genbikei-mizuyama_s_20260613.pdf": {
        "label": "10/11/12 厳美渓・瑞山・須川温泉線 土日祝（2026/06/13改正）",
        "route_name": "厳美渓・瑞山・須川温泉線",
        "default_line_no": "10",
        "calendar": "holiday",
    },
    "33120_nakatadanchi_20251001.pdf": {
        "label": "54 中田団地線 平日（2025/10/01改正）",
        "route_name": "中田団地線",
        "default_line_no": "54",
        "calendar": "weekday",
    },
    "33150_iwai-nankou_20251001.pdf": {
        "label": "磐井・南光病院線 平日/土日祝（2025/10/01改正）",
        "route_name": "磐井・南光病院線",
        "default_line_no": "病院",
        "calendar": "per_table_iwai",
    },
    "33170_oki_20251001.pdf": {
        "label": "沖線 平日・休校日運休（2025/10/01改正）",
        "route_name": "沖線",
        "default_line_no": "沖",
        "calendar": "weekday",
        "default_flags": ["no_school_holiday"],
        "default_note": "※休校日は運休になります",
    },
    "33200_sekigaoka_20251001.pdf": {
        "label": "55 関ヶ丘線 平日（2025/10/01改正）",
        "route_name": "関ヶ丘線",
        "default_line_no": "55",
        "calendar": "weekday",
    },
    "ichinoseki-jyunkan_20251001.pdf": {
        "label": "一関中心市街地循環線（2025/10/01改正）",
        "route_name": "一関中心市街地循環線",
        "default_line_no": "循環",
        "calendar": "all",
    },
    "oofunato-ichinoseki_w_20251001.pdf": {
        "label": "大船渡一関線・気仙沼一関線 平日（2025/10/01改正）",
        "route_name": "大船渡・気仙沼一関線",
        "default_line_no": "急行",
        "calendar": "weekday",
    },
    "oofunato-ichinoseki_s_20251001.pdf": {
        "label": "大船渡一関線 土日祝（2025/10/01改正）",
        "route_name": "大船渡一関線",
        "default_line_no": "急行",
        "calendar": "holiday",
    },
    "w.pdf": {
        "label": "一関営業所・一関駅線（2025/10/01改正）",
        "route_name": "一関営業所・一関駅線",
        "default_line_no": "駅線",
        "calendar": "station_table",
    },
}

TIME_RE = re.compile(r"^([0-2]?\d)\s*:\s*([0-5]\d)$")
TRAIL_TIME_RE = re.compile(r"^(.*?)\s+([0-2]?\d:[0-5]\d)$")
PLATFORM_PAREN_RE = re.compile(r"[（(]\s*(\d+)\s*番(?:のりば)?\s*[）)]")
CIRCLED_NUM_MAP = {"①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5", "⑥": "6", "⑦": "7", "⑧": "8", "⑨": "9", "⑩": "10"}


# ==============================================================================
# テキスト正規化・時刻ユーティリティ
# ==============================================================================

def norm_cell(val: Optional[str]) -> str:
    """セル文字列をNFKC正規化し、改行や余分な空白を整理する。"""
    if not val:
        return ""
    s = unicodedata.normalize("NFKC", val)
    s = s.replace("：", ":").replace("\u3000", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def parse_hhmm(val: str) -> Optional[str]:
    """時刻文字列を 'HH:MM' に正規化。時刻でなければ None。"""
    s = norm_cell(val)
    # セル内の時刻スペース分断を修復（例: "15: 32" -> "15:32", "1 5:38" -> "15:38"）
    s = re.sub(r"^(\d)\s+(\d):(\d\d)$", r"\1\2:\3", s)
    s = re.sub(r"^(\d{1,2})\s*:\s*(\d)\s*(\d)$", r"\1:\2\3", s)
    m = TIME_RE.match(s)
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h > 26 or mi > 59:
        return None
    return f"{h:02d}:{mi:02d}"


def hhmm_to_min(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def min_to_hhmm(total: int) -> str:
    return f"{(total // 60) % 24:02d}:{total % 60:02d}"


def clean_stop_and_platform(raw_name: str) -> Tuple[str, str]:
    """停留所セル文字列から正規化停留所名とのりば表記を分離する。"""
    s = norm_cell(raw_name)
    platform = ""

    # 丸数字のりば（例: 一関駅前⑦）
    for ch, num in CIRCLED_NUM_MAP.items():
        if ch in s:
            platform = f"{num}番のりば"
            s = s.replace(ch, "").strip()

    # 括弧のりば（例: 一関駅前(10番)）
    m = PLATFORM_PAREN_RE.search(s)
    if m:
        platform = f"{m.group(1)}番のりば"
        s = PLATFORM_PAREN_RE.sub("", s).strip()

    # 余分なスペースや記号整理
    s = re.sub(r"\s+", "", s)
    s = STOP_ALIAS_MAP.get(s, s)
    return s, platform


def load_stop_dictionary(dict_path: Path) -> Dict[str, Dict[str, str]]:
    """内蔵辞書と外部辞書（tools/stop_dictionary.json）をマージして返す。"""
    merged = {k: dict(v) for k, v in BUILTIN_STOP_DICT.items()}
    if dict_path.exists():
        try:
            ext = json.loads(dict_path.read_text(encoding="utf-8"))
            for k, v in ext.items():
                if isinstance(v, dict):
                    merged[k] = {**merged.get(k, {}), **v}
        except Exception as e:
            print(f"[WARN] 外部辞書の読み込みをスキップ: {e}", file=sys.stderr)
    return merged


def get_or_create_stop(
    stop_name: str,
    stop_dict: Dict[str, Dict[str, str]],
    stops_registry: Dict[str, Dict[str, Any]],
) -> str:
    """停留所名から正規IDを取得し、マスター辞書へ登録する。"""
    entry = stop_dict.get(stop_name, {})
    if entry.get("id"):
        stop_id = entry["id"]
    else:
        # 辞書に明示IDがない停留所でも安定かつ一意なIDを生成
        digest = hashlib.md5(stop_name.encode("utf-8")).hexdigest()[:8]
        stop_id = f"st_{digest}"
    kana = entry.get("kana", "")

    if stop_id not in stops_registry:
        stops_registry[stop_id] = {
            "id": stop_id,
            "name": stop_name,
            "kana": kana,
            "is_hub": stop_name in HUB_STOP_NAMES,
        }
    return stop_id


def parse_note_flags(cell_text: str, base_flags: List[str], base_note: str) -> Tuple[List[str], str]:
    """備考/注釈セルの記号から exclude_flags と窓口メモを生成する。"""
    flags = list(base_flags)
    notes = [base_note] if base_note else []
    s = norm_cell(cell_text)

    if "●" in s:
        if "no_holiday" not in flags:
            flags.append("no_holiday")
        notes.append("●印：土日祝運休（平日のみ運行）")
    if "★" in s:
        if "sukawa_alternative" not in flags:
            flags.append("sukawa_alternative")
        notes.append("★印：須川温泉運休時の代替運行")
    if "▲" in s:
        if "sukawa_suspended" not in flags:
            flags.append("sukawa_suspended")
        notes.append("▲印：須川温泉運休時は非運行")
    if "休校" in s:
        if "no_school_holiday" not in flags:
            flags.append("no_school_holiday")
        notes.append("休校日運休")
    if "※" in s:
        notes.append("※備考あり（原紙PDFで運行条件を確認）")

    # 重複メモ除去
    uniq_notes = list(dict.fromkeys(n for n in notes if n))
    return flags, " ／ ".join(uniq_notes)


# ==============================================================================
# パーサー1: 標準「停留所×便」マトリクス表の解析
# ==============================================================================

def expand_merged_line_numbers(row: List[str], start_col: int) -> Dict[int, str]:
    """
    厳美渓線のように系統番号セルに '10 10 11 10' と複数便分が結合され、
    右隣が空セルになっているケースを列インデックスごとに展開する。
    """
    col_line_no: Dict[int, str] = {}
    c = start_col
    while c < len(row):
        val = norm_cell(row[c])
        if not val:
            c += 1
            continue
        tokens = val.split()
        if len(tokens) > 1:
            for offset, tok in enumerate(tokens):
                if c + offset < len(row):
                    col_line_no[c + offset] = tok
            c += len(tokens)
        else:
            col_line_no[c] = val
            c += 1
    return col_line_no


def parse_matrix_table(
    raw_table: List[List[Optional[str]]],
    pdf_name: str,
    table_tag: str,
    route_name: str,
    default_line_no: str,
    calendar: str,
    default_flags: List[str],
    default_note: str,
    stop_dict: Dict[str, Dict[str, str]],
    stops_registry: Dict[str, Dict[str, Any]],
    routes_map: Dict[str, Dict[str, Any]],
    trips_out: List[Dict[str, Any]],
    warnings: List[str],
) -> int:
    """1つのマトリクス表を解析して routes / trips へ追加し、生成便数を返す。"""
    if not raw_table or len(raw_table) < 3:
        return 0

    rows = [[norm_cell(c) for c in r] for r in raw_table]
    max_cols = max(len(r) for r in rows)
    rows = [r + [""] * (max_cols - len(r)) for r in rows]

    # 1. 表タイトル行（方向メモ）とメタ行（系統番号・備考・注釈）を特定
    direction_text = ""
    line_no_map: Dict[int, str] = {}
    note_row: List[str] = [""] * max_cols
    data_start_row = 0

    # 停留所名が入る列インデックスを推定（通常は1列目、運賃列がなければ0列目）
    stop_col = 1 if max_cols >= 3 else 0

    for r_idx, r in enumerate(rows[:6]):
        joined = " ".join(c for c in r if c)
        # タイトル行（→ や 右回り・左回りを含む）
        if r_idx == 0 and ("→" in joined or "回り" in joined or "回 り" in joined):
            direction_text = r[0].replace(" ", "") if "回り" in r[0].replace(" ", "") else r[0]
            data_start_row = r_idx + 1
            continue
        # 系統番号行
        if any("系統番号" in c for c in r[:2]):
            line_no_map = expand_merged_line_numbers(r, stop_col + 1)
            data_start_row = r_idx + 1
            continue
        # 備考・注釈行
        if any(("備考" in c.replace(" ", "") or "注釈" in c.replace(" ", "")) for c in r[:2]):
            note_row = r
            data_start_row = r_idx + 1
            continue
        # 運賃ヘッダーのみの行（大船渡一関線など）
        if any("からの運賃" in c for c in r[:2]) and not any(parse_hhmm(c) for c in r[stop_col:]):
            # 備考記号（※等）が同居している場合があるため拾う
            if any(sym in joined for sym in ("●", "★", "▲", "※")):
                note_row = r
            data_start_row = r_idx + 1
            continue
        # 時刻が含まれる最初の行に到達したらそこがデータ開始
        if any(parse_hhmm(c) for c in r[stop_col:]) or any(TRAIL_TIME_RE.match(c) for c in r[:2]):
            data_start_row = r_idx
            break

    # 案内表タイトル行（例: "一関営業所→一関駅前(6番のりば)→千厩BT"）から停留所ごとののりば情報を抽出
    header_platforms: Dict[str, str] = {}
    if direction_text:
        for seg in re.split(r"[→・～~]", direction_text):
            seg_name, seg_plat = clean_stop_and_platform(seg)
            if seg_name and seg_plat:
                header_platforms[seg_name] = seg_plat

    # 2. データ行のクリーニング（沖線・関ヶ丘線の「停留所名 + 1便目時刻」同居セル分離）
    cleaned_rows: List[Tuple[str, str, List[Optional[str]]]] = []
    for r_idx in range(data_start_row, len(rows)):
        r = list(rows[r_idx])
        stop_raw = r[stop_col]

        # 停留所名セルの末尾に時刻がくっついており、右隣が空の場合は分離して復元
        m_trail = TRAIL_TIME_RE.match(stop_raw)
        if m_trail and (stop_col + 1 < len(r)) and not r[stop_col + 1]:
            stop_raw = m_trail.group(1).strip()
            r[stop_col + 1] = m_trail.group(2).strip()

        # 時刻セルを抽出
        times = [parse_hhmm(c) for c in r[stop_col + 1 :]]
        if not any(times):
            continue

        stop_name, platform = clean_stop_and_platform(stop_raw)
        # 停留所セル側にのりば表記がない場合は、案内表タイトル行の「〇番のりば」を優先補完
        if not platform and stop_name in header_platforms:
            platform = header_platforms[stop_name]
        if not stop_name:
            warnings.append(f"{pdf_name} ({table_tag}): 行{r_idx + 1} の停留所名が空のためスキップ")
            continue

        cleaned_rows.append((stop_name, platform, times))

    if len(cleaned_rows) < 2:
        return 0

    # 3. 縦方向（列＝1便）ごとに stop_times を組み立て
    num_trip_cols = len(cleaned_rows[0][2])
    created_trips = 0

    for col_offset in range(num_trip_cols):
        abs_col = stop_col + 1 + col_offset
        stop_times: List[Dict[str, str]] = []

        for stop_name, platform, times in cleaned_rows:
            t = times[col_offset] if col_offset < len(times) else None
            if not t:
                continue
            stop_id = get_or_create_stop(stop_name, stop_dict, stops_registry)
            # 同一便で直前と同じ停留所（着・発の2行分割）が連続する場合は1停車に統合
            if stop_times and stop_times[-1]["stop_id"] == stop_id:
                stop_times[-1]["departure"] = t
                if platform and not stop_times[-1]["platform"]:
                    stop_times[-1]["platform"] = platform
            else:
                stop_times.append(
                    {
                        "stop_id": stop_id,
                        "arrival": t,
                        "departure": t,
                        "platform": platform,
                    }
                )

        if len(stop_times) < 2:
            continue

        line_no = line_no_map.get(abs_col, default_line_no)
        # 系統番号が全角や余分な空白を含む場合に整理
        line_no = norm_cell(line_no) or default_line_no

        note_cell = note_row[abs_col] if abs_col < len(note_row) else ""
        flags, note = parse_note_flags(note_cell, default_flags, default_note)

        # 始発・終着停留所名から方向メモを補完
        first_stop_name = stops_registry[stop_times[0]["stop_id"]]["name"]
        last_stop_name = stops_registry[stop_times[-1]["stop_id"]]["name"]
        dir_label = direction_text if direction_text else f"{first_stop_name} → {last_stop_name}"

        # 同一PDF・同一表・同一系統番号で route_id をグループ化
        stem = Path(pdf_name).stem
        route_id = f"{stem}_{table_tag}_{line_no}"
        if route_id not in routes_map:
            routes_map[route_id] = {
                "route_id": route_id,
                "line_no": line_no,
                "route_name": route_name,
                "direction": dir_label,
                "pdf_file": pdf_name,
            }

        dep_tag = stop_times[0]["departure"].replace(":", "")
        trip_id = f"{route_id}_{calendar}_{dep_tag}_c{col_offset + 1:02d}"

        trips_out.append(
            {
                "trip_id": trip_id,
                "route_id": route_id,
                "calendar": calendar,
                "exclude_flags": flags,
                "note": note,
                "fare_table_id": None,
                "stop_times": stop_times,
            }
        )
        created_trips += 1

    return created_trips


# ==============================================================================
# パーサー2: 駅時刻表型（w.pdf: 一関営業所・一関駅線）
# ==============================================================================

def parse_station_table_pdf(
    pdf: Any,
    pdf_name: str,
    hint: Dict[str, Any],
    stop_dict: Dict[str, Dict[str, str]],
    stops_registry: Dict[str, Dict[str, Any]],
    routes_map: Dict[str, Dict[str, Any]],
    trips_out: List[Dict[str, Any]],
) -> int:
    """w.pdf（時間×分の駅時刻表スタイル、上表=平日・下表=土日祝）を解析する。"""
    page = pdf.pages[0]
    tables = page.extract_tables() or []
    calendars = ["weekday", "holiday"]
    travel_min = 7  # 原紙表記「所要6〜8分」の中央値7分を採用

    depot_id = get_or_create_stop("一関営業所", stop_dict, stops_registry)
    sta_id = get_or_create_stop("一関駅前", stop_dict, stops_registry)

    r_to_sta = "w_depot_to_sta"
    r_to_depot = "w_sta_to_depot"
    routes_map[r_to_sta] = {
        "route_id": r_to_sta,
        "line_no": hint["default_line_no"],
        "route_name": hint["route_name"],
        "direction": "一関営業所 → 一関駅前（所要6〜8分）",
        "pdf_file": pdf_name,
    }
    routes_map[r_to_depot] = {
        "route_id": r_to_depot,
        "line_no": hint["default_line_no"],
        "route_name": hint["route_name"],
        "direction": "一関駅前（7番のりば）→ 一関営業所（所要6〜8分）",
        "pdf_file": pdf_name,
    }

    created = 0
    for t_idx, raw_table in enumerate(tables[:2]):
        cal = calendars[t_idx]
        for row in raw_table:
            cells = [norm_cell(c) for c in row]
            # 行内の「○時」セルの位置をすべて見つける（左ブロック=営業所発、右ブロック=駅前⑦発）
            hour_positions = []
            for idx, val in enumerate(cells):
                m = re.match(r"^(\d{1,2})時$", val)
                if m:
                    hour_positions.append((idx, int(m.group(1))))

            for blk_i, (h_col, hour_val) in enumerate(hour_positions):
                next_h_col = hour_positions[blk_i + 1][0] if blk_i + 1 < len(hour_positions) else len(cells)
                is_from_depot = (blk_i == 0)
                for c_i in range(h_col + 1, next_h_col):
                    m_min = re.match(r"^(\d{1,2})$", cells[c_i])
                    if not m_min:
                        continue
                    dep_m = hour_val * 60 + int(m_min.group(1))
                    arr_m = dep_m + travel_min
                    dep_str = min_to_hhmm(dep_m)
                    arr_str = min_to_hhmm(arr_m)

                    if is_from_depot:
                        rid = r_to_sta
                        st = [
                            {"stop_id": depot_id, "arrival": dep_str, "departure": dep_str, "platform": ""},
                            {"stop_id": sta_id, "arrival": arr_str, "departure": arr_str, "platform": "降車場"},
                        ]
                    else:
                        rid = r_to_depot
                        st = [
                            {"stop_id": sta_id, "arrival": dep_str, "departure": dep_str, "platform": "7番のりば"},
                            {"stop_id": depot_id, "arrival": arr_str, "departure": arr_str, "platform": ""},
                        ]

                    trips_out.append(
                        {
                            "trip_id": f"{rid}_{cal}_{dep_str.replace(':', '')}",
                            "route_id": rid,
                            "calendar": cal,
                            "exclude_flags": [],
                            "note": "所要6〜8分（到着時刻は目安+7分）",
                            "fare_table_id": None,
                            "stop_times": st,
                        }
                    )
                    created += 1

    return created


# ==============================================================================
# 自動検算エンジン
# ==============================================================================

def validate_timetable(data: Dict[str, Any]) -> Dict[str, Any]:
    """生成された timetable.json の整合性・時刻逆転・異常所要時間・読み未設定を全件検算する。"""
    stop_map = {s["id"]: s for s in data["stops"]}
    issues: List[str] = []
    missing_kana: List[str] = []

    for s in data["stops"]:
        if not s.get("kana"):
            missing_kana.append(s["name"])

    for trip in data["trips"]:
        st = trip.get("stop_times", [])
        if len(st) < 2:
            issues.append(f"便 {trip['trip_id']}: 停車数が2未満")
            continue
        prev_min = None
        prev_name = ""
        for item in st:
            t_min = hhmm_to_min(item["departure"])
            sname = stop_map.get(item["stop_id"], {}).get("name", item["stop_id"])
            if prev_min is not None:
                diff = t_min - prev_min
                if diff < 0:
                    issues.append(
                        f"時刻逆転: {trip['trip_id']} ({prev_name} {min_to_hhmm(prev_min)} -> {sname} {item['departure']})"
                    )
                elif diff > 90:
                    issues.append(
                        f"区間時間異常(+{diff}分): {trip['trip_id']} ({prev_name} -> {sname})"
                    )
            prev_min = t_min
            prev_name = sname

    return {
        "total_stops": len(data["stops"]),
        "hub_stops": sum(1 for s in data["stops"] if s["is_hub"]),
        "total_routes": len(data["routes"]),
        "total_trips": len(data["trips"]),
        "missing_kana_count": len(missing_kana),
        "missing_kana_samples": missing_kana[:30],
        "issues": issues,
    }


# ==============================================================================
# メイン処理
# ==============================================================================

def main() -> int:
    script_dir = Path(__file__).resolve().parent
    project_root = script_dir.parent

    parser = argparse.ArgumentParser(description="DiaDesk 全時刻表PDF解析・実運用JSONビルドツール")
    parser.add_argument("--pdf-dir", type=Path, default=project_root / "時刻表", help="PDFディレクトリ")
    parser.add_argument("--dict-file", type=Path, default=script_dir / "stop_dictionary.json", help="外部停留所辞書JSON")
    parser.add_argument(
        "--out-json",
        type=Path,
        default=project_root / "data" / "timetable_draft.json",
        help="出力JSONパス（実運用反映時は data/timetable.json を指定）",
    )
    parser.add_argument(
        "--out-summary",
        type=Path,
        default=script_dir / "extract_review_summary.txt",
        help="検算サマリー出力パス",
    )
    parser.add_argument(
        "--bump-sw",
        type=Path,
        default=None,
        help="指定した sw.js の CACHE_NAME バージョンを自動更新する（例: sw.js）",
    )
    args = parser.parse_args()

    if not args.pdf_dir.exists():
        print(f"[ERROR] PDFディレクトリが見つかりません: {args.pdf_dir}", file=sys.stderr)
        return 1

    pdf_files = sorted(args.pdf_dir.glob("*.pdf"))
    stop_dict = load_stop_dictionary(args.dict_file)

    stops_registry: Dict[str, Dict[str, Any]] = {}
    routes_map: Dict[str, Dict[str, Any]] = {}
    trips_out: List[Dict[str, Any]] = []
    pdf_meta_list: List[Dict[str, str]] = []
    file_reports: List[str] = []
    parse_warnings: List[str] = []

    for pdf_path in pdf_files:
        fname = pdf_path.name
        hint = PDF_META_HINTS.get(
            fname,
            {
                "label": pdf_path.stem,
                "route_name": pdf_path.stem,
                "default_line_no": "-",
                "calendar": "all",
            },
        )
        pdf_meta_list.append({"file": fname, "label": hint["label"]})

        file_trips = 0
        with pdfplumber.open(str(pdf_path)) as pdf:
            if hint.get("calendar") == "station_table":
                file_trips = parse_station_table_pdf(
                    pdf, fname, hint, stop_dict, stops_registry, routes_map, trips_out
                )
            else:
                for p_idx, page in enumerate(pdf.pages):
                    tables = page.extract_tables() or []
                    for t_idx, tbl in enumerate(tables):
                        # 厳美渓線ページ左上の小さな凡例テーブル（2x1等）をスキップ
                        if len(tbl) < 4 or max((len(r) for r in tbl), default=0) < 3:
                            continue

                        # 磐井・南光病院線は1ページ4表（奇数表=平日、偶数表=土日祝）
                        if hint.get("calendar") == "per_table_iwai":
                            cal = "weekday" if (t_idx % 2 == 0) else "holiday"
                        else:
                            cal = hint.get("calendar", "all")

                        tag = f"p{p_idx + 1}t{t_idx + 1}"
                        cnt = parse_matrix_table(
                            raw_table=tbl,
                            pdf_name=fname,
                            table_tag=tag,
                            route_name=hint["route_name"],
                            default_line_no=hint["default_line_no"],
                            calendar=cal,
                            default_flags=hint.get("default_flags", []),
                            default_note=hint.get("default_note", ""),
                            stop_dict=stop_dict,
                            stops_registry=stops_registry,
                            routes_map=routes_map,
                            trips_out=trips_out,
                            warnings=parse_warnings,
                        )
                        file_trips += cnt

        file_reports.append(f"  - {fname:<44} : {file_trips:3d} 便抽出")

    # 出力JSONの組み立て
    timetable = {
        "meta": {
            "version": "1.0.0",
            "revision_date": "2026-06-13",
            "operator": "岩手県交通 一関・千厩・大船渡管内（全13PDF統合）",
            "pdf_base_path": "./時刻表/",
            "pdf_files": pdf_meta_list,
        },
        "fare_tables": {},
        "stops": sorted(stops_registry.values(), key=lambda s: (not s["is_hub"], s["kana"] or s["name"])),
        "routes": list(routes_map.values()),
        "trips": trips_out,
    }

    # 自動検算
    val = validate_timetable(timetable)

    # 保存
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(timetable, ensure_ascii=False, indent=2), encoding="utf-8")

    # Service Worker の CACHE_NAME 自動バンプ
    if args.bump_sw and args.bump_sw.exists():
        sw_text = args.bump_sw.read_text(encoding="utf-8")
        stamp = datetime.datetime.now().strftime("%Y%m%d%H%M")
        new_cache = f"const CACHE_NAME = 'diadesk-cache-v2.0-{stamp}';"
        updated_sw, count = re.subn(
            r"const\s+CACHE_NAME\s*=\s*['\"][^'\"]+['\"]\s*;",
            new_cache,
            sw_text,
            count=1,
        )
        if count > 0:
            args.bump_sw.write_text(updated_sw, encoding="utf-8")
            print(f"[INFO] {args.bump_sw} の CACHE_NAME を更新しました -> diadesk-cache-v2.0-{stamp}")

    # 検算サマリー作成
    summary_lines = [
        "=" * 74,
        "DiaDesk 全PDF解析・自動検算レポート",
        f"実行日時: {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        f"出力先  : {args.out_json}",
        "=" * 74,
        f"対象PDF : {len(pdf_files)} 件",
        f"停留所数: {val['total_stops']} 箇所（うち乗換ハブ: {val['hub_stops']} 箇所）",
        f"系統数  : {val['total_routes']} 系統",
        f"総便数  : {val['total_trips']} 便",
        "",
        "【ファイル別 抽出便数】",
        *file_reports,
        "",
        f"【時刻・構造検算エラー】: {len(val['issues'])} 件",
    ]
    for iss in val["issues"][:30]:
        summary_lines.append(f"  [!] {iss}")
    if len(val["issues"]) > 30:
        summary_lines.append(f"  ... ほか {len(val['issues']) - 30} 件")

    summary_lines.append("")
    summary_lines.append(f"【抽出時の警告】: {len(parse_warnings)} 件")
    for w in parse_warnings[:20]:
        summary_lines.append(f"  [WARN] {w}")

    summary_lines.append("")
    summary_lines.append(f"【読みがな(kana)未登録の停留所】: {val['missing_kana_count']} 件")
    if val["missing_kana_samples"]:
        summary_lines.append("  例: " + ", ".join(val["missing_kana_samples"]))
    summary_lines.append("=" * 74)

    summary_text = "\n".join(summary_lines)
    args.out_summary.parent.mkdir(parents=True, exist_ok=True)
    args.out_summary.write_text(summary_text, encoding="utf-8")

    print(summary_text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
