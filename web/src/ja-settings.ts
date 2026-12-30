// The scenario settings of FluffySim's windows in Japanese, by the English exactly as FluffySim writes it. A list of
// their own, asked before ja-sim.ts: "Fire", "Line" or "Swap" mean something else there. [Name] is a name of the game's.

const ELEMENTS: Record<string, string> = { Fire: '炎', Ice: '氷', Lightning: '雷' };
const orders = Object.keys(ELEMENTS).flatMap((a) => Object.keys(ELEMENTS).flatMap((b) => Object.keys(ELEMENTS).map((c) => [a, b, c]))).filter((o) => new Set(o).size === 3);
// Fall of Faith's four tethers, "FLLF".
const tethers = Array.from({ length: 16 }, (_, n) => [8, 4, 2, 1].map((bit) => (n & bit ? 'L' : 'F')).join(''));

export const JA_SETTINGS: Record<string, string> = {
  // ---- Values
  'Random': 'ランダム', 'Auto': '自動', 'Yes': 'はい', 'No': 'いいえ', 'None': 'なし',
  'N': '北', 'NE': '北東', 'E': '東', 'SE': '南東', 'S': '南', 'SW': '南西', 'W': '西', 'NW': '北西',
  'North': '北', 'East': '東', 'South': '南', 'West': '西', 'Northeast': '北東', 'Northwest': '北西',
  'N/S': '南北', 'NE/SW': '北東／南西', 'E/W': '東西', 'SE/NW': '南東／北西', 'NE-SW': '北東－南西', 'NW-SE': '北西－南東',
  'Supports': 'TH', 'DPS': 'DPS', 'Clockwise': '時計回り', 'Counterclockwise': '反時計回り', 'Counter-clockwise': '反時計回り',
  'Main tank': 'MT', 'Off tank': 'ST', 'Regen healer': 'H1', 'Shield healer': 'H2', 'Melee A': 'D1', 'Melee B': 'D2', 'Phys ranged': 'D3', 'Caster': 'D4',
  'Phys ranged (default)': 'D3（標準）',
  'First': '1番目', 'Second': '2番目', 'Third': '3番目', 'Truth': 'ホント', 'Lie': 'ウソ', 'Real': 'ホント', 'Fake': 'ウソ',
  'Spread': '散開', 'Spreads': '散開', 'Pairs': 'ペア', 'Spread markers': '散開マーカー', 'Stack markers': '頭割りマーカー',
  ...ELEMENTS, 'Water': '水', 'Wind': '風', 'Light': '光', 'Dark': '闇', 'Free': 'なし', 'Headwind': '向かい風', 'Tailwind': '追い風',
  ...Object.fromEntries(orders.flatMap((o) => { const to = o.map((e) => ELEMENTS[e]).join('→'); return [[o.join(', '), to], [o.join(''), to]]; })),
  ...Object.fromEntries(tethers.map((o) => [o, o.replaceAll('F', '炎').replaceAll('L', '雷')])),

  // ---- Every window
  'Reset to defaults': '初期設定に戻す', 'Fight': 'ギミック全体', 'Editing': '設定する枠', '{who} — bot': '{who}（ボット）', '{who} — you': '{who}（自分）', '{who} — {v}': '{who}（{v}）',
  'Every setting in this scenario is one roll the whole sim shares.': 'この設定はどれも、全員に共通です。',
  'Everything here is per player -- use the button below.': 'このギミックの設定は、すべてプレイヤーごとです。',
  "Which seat the rows below are for. Each seat keeps its own settings; everyone left on Random gets the fight's usual roll.": 'どの枠の設定かを選びます。設定は枠ごとに保存され、ランダムのままの枠はいつもどおり抽選されます。',
  'Advanced / Exact Pattern Overrides': '詳細設定：パターンを直接指定',
  'Practice Assignment': '自分の担当', 'Assignment': '担当', 'Tanks': 'タンク',
  'MT on Exdeath, ST on Chaos': 'MTが[Exdeath]、STが[Chaos]', 'MT on Chaos, ST on Exdeath': 'MTが[Chaos]、STが[Exdeath]',
  'Require invulnerability (tank practice)': '無敵を必須にする（タンク練習）', 'Tank practice': 'タンク練習',

  // ---- Futures Rewritten
  'Mana order from west to east: H1 H2 MT ST D1 D2 D3 D4. First and third tethers go west; second and fourth go east. Swap promptly after the first two fetters expire.':
    'Manaの並び順は西から H1 H2 MT ST D1 D2 D3 D4。1本目と3本目の線は西、2本目と4本目は東。最初の2人の拘束が解けたら、すぐに入れ替わります。',
  'Tether {n}': '線{n}本目', 'Tether{n}': '線{n}本目', 'Untethered': '線なし', 'My tether element': '自分の線の属性',
  'Local practice cone outlines (resolution only)': '扇範囲の枠を表示（着弾時のみ）',
  'Element pattern (0 = Random)': '属性のパターン（0＝ランダム）', 'Tether permutation (0 = Random)': '線の付く順番（0＝ランダム）',
  'Exact overrides replace Simple practice filters. Bit 0 is tether 1; a set bit means Fire.': '直接指定すると、簡単な設定は使われません。ビット0が線1本目で、1なら炎です。',
  'Twin order': '双剣技の順番', 'Stillness first': '[Twin Stillness]が先', 'Silence first': '[Twin Silence]が先',
  'Kick': '蹴り', 'Axe': '[a40202|Axe Kick]', 'Scythe': '[Scythe Kick]', 'Frigid Stone targets': '[Frigid Stone]の対象', 'First icicle axis': '最初の[Icicle Impact]の方向',
  'Gaze origin': '視線の方角', 'Oracle destination': '[Oracle of Darkness]の移動先',
  'Blue mirror': '青い鏡', 'Mirror marker fallback': '鏡の位置をマーカーでも表示',
  'Start in the ring formation. Resolve chains and towers, bait puddles, then handle the orbs, Banish III and House of Light. Keep chains within 25 yalms and avoid entering active puddles.':
    '円形に並んで開始。鎖と塔を処理して床を誘導し、続いて光の玉、[Banish III]、最後の扇範囲を処理します。鎖は25m以内に保ち、出ている床には入らないこと。',
  'Puddle targets': '床を誘導する人', 'First orb trio': '最初の光の玉3つ', 'North + SW + SE': '北＋南西＋南東', 'South + NW + NE': '南＋北西＋北東',
  'Practice Ultimate Relativity through Shell Crusher. Use the single yellow tether as north. Attack 1/2: NW/NE short DPS; Bind 1/2: SW/SE long supports; Attack 3: S short support/Ice; Ignore 1/2: W support/E DPS mid Fire; Bind 3: single-yellow long DPS/Ice. Face outward before Return.':
    '[Ultimate Relativity]を[Shell Crusher]まで練習します。1本だけの黄色い線を北とします。攻撃1・2：北西・北東の早ファイガDPS。足止め1・2：南西・南東の遅ファイガTH。攻撃3：南の早ファイガTHかブリザガ。禁止1・2：西のTHと東のDPSで中ファイガ。足止め3：黄色い線側の遅ファイガDPSかブリザガ。[s2452|Return]の前に外を向きます。',
  'Single yellow tether': '1本だけの黄色い線', 'Ice role': 'ブリザガの担当', 'Long DPS': '遅DPS', 'Short support': '早TH', 'Force role assignment': '担当を決める枠',
  'Hourglass spins': '砂時計の回転', 'Random independently': 'それぞれランダム', 'All clockwise': 'すべて時計回り', 'All counterclockwise': 'すべて反時計回り', 'Custom mask': '個別に指定', 'Clockwise mask (0-255)': '時計回りにする砂時計（0〜255）',
  'ShortDps1': '早ファイガDPS 1', 'ShortDps2': '早ファイガDPS 2', 'MidDps': '中ファイガDPS', 'LongDps': '遅ファイガDPS', 'ShortSupport': '早ファイガTH', 'MidSupport': '中ファイガTH', 'LongSupport1': '遅ファイガTH 1', 'LongSupport2': '遅ファイガTH 2',
  'Mana Permaswap / Coloured Apocalypse. Read the initial exterior lights and follow their rotation; swaps remain permanent. Use Practice invulnerability when baiting Darkest Dance.':
    'Mana式。一度入れ替わったら最後までそのままです。最初に外周で光った位置を見て、回転を追います。[Darkest Dance]は無敵で誘導します。',
  'Practice Water Assignment': '自分の[Dark Water III]', 'No Water': 'なし', 'Short Water': '早', 'Medium Water': '中', 'Long Water': '遅', 'Short': '早', 'Medium': '中', 'Long': '遅',
  'Swap Practice': '入れ替わりの練習', 'Force player swap (H2/D4 ineligible)': '自分が入れ替わる（H2/D4は対象外）', 'Force no player swap': '自分は入れ替わらない', 'Swap': '入れ替わる', 'Stay': 'そのまま',
  'H2 and D4 are lowest priority and never swap.': 'H2とD4は優先順位がいちばん低く、入れ替わることはありません。',
  'Apocalypse Rotation': '[Apocalypse]の回転', 'Water permutation (-1 random)': '[Dark Water III]の割り当て（-1＝ランダム）',
  'First lights N/S, NE/SW, E/W, SE/NW (-1 random)': '最初に光る方向：南北、北東／南西、東西、南東／北西（-1＝ランダム）',
  'Spirit Taker seat (-1 random)': '[Spirit Taker]の対象（-1＝ランダム）', 'Dance bait seat (-1 PLD > ST; exact must match priority)': '[Darkest Dance]の誘導役（-1＝ナイト優先、次にST。指定も優先順位どおりに）',
  'Mana Nukemaru bowtie: H1 H2 MT ST north; D1 D2 D3 D4 south. Resolve D2/D3 and tether sorting, then adjust Water before the cones. Keep tethers between 8 and 26 yalms. The bait tank uses Practice invulnerability before Somber Dance.':
    'Mana・ぬけまる式（リボン型）：北に H1 H2 MT ST、南に D1 D2 D3 D4。D2とD3、線の順に位置を調整し、扇範囲の前に[Dark Water III]を調整します。線の長さは8〜26mに保つこと。誘導役のタンクは[Somber Dance]の前に無敵を使います。',
  'Tethered': '線あり', 'Tethered + Water': '線あり＋[Dark Water III]', 'Untethered + Water': '線なし＋[Dark Water III]', 'TetheredWater': '線あり＋[Dark Water III]', 'UntetheredWater': '線なし＋[Dark Water III]',
  'Tether Pattern': '線の形', 'Bowtie': 'リボン型', 'Box': '四角型', 'Hourglass': '砂時計型', 'Water Adjustment': '[Dark Water III]の調整', 'Required': 'あり', 'Not Required': 'なし',
  'Hallowed Wings cleave': '[Hallowed Wings]が当たる側', 'Somber Dance bait': '[Somber Dance]の誘導役', 'Auto (MT; ST if MT is PLD)': '自動（MT。MTがナイトならST）',
  'Assignment pattern (-1 random)': '担当のパターン（-1＝ランダム）', 'Spirit Taker target': '[Spirit Taker]の対象',
  '{x}: {who}; Waters {v}. D2/D3 side adjustment: True.': '{x}：{who}。[Dark Water III]は{v}。D2／D3の調整あり。',
  '{x}: {who}; Waters {v}. D2/D3 side adjustment: False.': '{x}：{who}。[Dark Water III]は{v}。D2／D3の調整なし。',
  'No encounter-valid combination matches your practice filters.': 'この組み合わせは、実際のギミックでは起こりません。',
  'Your debuffs': '自分のデバフ', 'Red + Ice': '赤ブリザガ', 'Red + Aero': '赤エアロガ', 'Blue + Darkness': '青[Unholy Darkness]', 'Blue + Ice / Water / Eruption': '青ブリザガ／ウォタガ／[Eruption]',
  'Blue + Ice': '青ブリザガ', 'Blue + Water': '青ウォタガ', 'Blue + Eruption': '青[Eruption]',
  'Slowed hourglasses': '遅い砂時計', 'NW + SE': '北西＋南東', 'NE + SW': '北東＋南西', 'Last safe corner': '最後の安置', 'Require Tank Mitigation': 'タンクの軽減を必須にする',
  'Optional approximate Hallowed Wings mitigation check. Movement, debuffs and knockbacks always apply. Local actions must be enabled. Tank defensive recasts reset on Start/Restart.':
    '[Hallowed Wings]の軽減が足りているかを、おおまかに判定します。移動、デバフ、ノックバックはいつも判定されます。タンクの防御アクションのリキャストは、開始とリスタートでリセットされます。',
  'Resolve terminal enrage': '時間切れの攻撃まで進める', 'Practice ends before the lethal strike unless enabled. Boss HP and the final DPS race are not simulated.': 'オフなら、時間切れの攻撃の直前で終わります。ボスのHPと最後のDPSチェックは再現していません。',
  'Starting pocket': '最初の安置', 'Mirrored': '左右反転',
  'First tower is relative South: H1/H2. After the first wing, D1/D2 cross to the far tower that was cleaved; D3/D4 take the near tower.':
    '最初の塔を南とみなし、H1とH2が踏みます。1回目の翼のあと、D1とD2は攻撃された側の遠い塔へ、D3とD4は近い塔へ。',
  'First tower': '最初の塔', 'Second tower': '2番目の塔', 'First wing': '最初の翼',

  // ---- Dancing Mad
  'Knockback tether': 'ノックバックの線', 'Fire markers': '炎のマーカー', 'Final fire': '最後の[Fire III]', 'Final thunder': '最後の[Thunder III]',
  'Mystery Magic {n} ice': '[Mystery Magic]（{n}回目）の[Blizzard III]', 'Mystery Magic {n} fire': '[Mystery Magic]（{n}回目）の[Fire III]', 'Mystery Magic {n} thunder': '[Mystery Magic]（{n}回目）の[Thunder III]',
  'First set spreads': '1回目に散開する組', 'Second set spreads': '2回目に散開する組', 'First half-room cleave': '1回目の半面攻撃', 'Second half-room cleave': '2回目の半面攻撃',
  'Same-arrow group': '矢印が同じ組', 'Confused group': '混乱する組', 'Gaze': '視線', 'Indolent Will (look away)': '[Indolent Will]（見ない）', 'Ave Maria (look at)': '[Ave Maria]（見る）',
  'Chariot': '円範囲', 'Cone': '扇範囲', 'Support Stack': 'THの頭割り', 'Dps Stack': 'DPSの頭割り',
  'Centre triangle': '中央の三角形', 'Points west': '西向き', 'Points east': '東向き', "Wings cleave Kefka's": '翼が当たる側（[Kefka]から見て）', 'Right half': '右半面', 'Left half': '左半面',
  'First element': '最初の属性', 'Fire crystal': '炎のクリスタル', 'Wind crystal': '風のクリスタル', 'Clockwise of fire': '炎の時計回り側', 'Counter-clockwise of fire': '炎の反時計回り側',
  'Implosion': '[Implosion]', 'Longitudinal': '[Longitudinal Implosion]', 'Latitudinal': '[Latitudinal Implosion]',
  'First clone': '最初の分身', 'Clone order': '分身の順番', 'Bosses held at': 'ボスを持つ位置', 'Umbra Smash bait': '[Umbra Smash]の誘導役',
  'Your number': '自分の番号', 'Your wind': '自分の風', 'number': '番号', 'wind': '風', 'Numbers set': '指定した番号', 'Winds set': '指定した風',
  'Thunder III plan': '[Thunder III]の受け方', 'Tank bots follow this plan.': 'タンクのボットは、この受け方に合わせて動きます。', "Only the host's plan is used in multiplayer.": 'マルチプレイではホストの設定が使われます。',
  'After the charges (~{v}s)': '突進のあと（約{v}秒）', 'Set {n} (~{v}s)': '{n}回目（約{v}秒）', 'MT invulns both': 'MTが2発とも無敵', 'ST invulns both': 'STが2発とも無敵',
  'Share, MT first': '分け合う：MTが先', 'Share, ST first': '分け合う：STが先',
  'The next set (~{v}s) is shared the same way; after an invuln, the other tank invulns it.': '次（約{v}秒）も同じように分け合います。無敵で受けた場合は、もう1人のタンクが無敵で受けます。',
  "Both tanks already shared the other set -- their own mitigation kit's big cooldowns (120s/90s) can't recover in ~41s, so neither can reach the required mitigation again.":
    'もう片方の回をすでに2人で分け合っています。リキャスト120秒・90秒の防御アクションは約41秒では戻らず、軽減が足りません。',
  "That tank already invulns the other set -- no tank invuln recovers in ~41s, so they can't do both.": 'そのタンクは、もう片方の回で無敵を使います。無敵は約41秒では戻らないため、両方は受けられません。',
  'Line': '線の順番', 'line': '線の順番', 'Lines set': '指定した順番', 'Accretion': '[Accretion]', 'Accretion set': '[Accretion]の指定',
  'Exdeath {n}': '[Exdeath]（{n}回目）', 'Chaos {n}': '[Chaos]（{n}回目）', 'Opposite to {n}': '{n}回目の逆', 'OppositeTo{n}': '{n}回目の逆',
  'NE-SW line': '北東－南西の列', 'NW-SE line': '北西－南東の列', 'Forward': '順方向', 'Reversed': '逆方向', 'Leads first': '先に来る列', 'Stack target': '頭割りの対象', 'Random per tick': '毎回ランダム',
  'Starting quadrant': '開始する方角', 'Rotation': '回転',
  'Second Orchestra (ST invulns, MT carries Flare Diffusion)': '2回目の[Maddening Orchestra]（STが無敵、MTがフレアを運ぶ）',
  'Your debuff': '自分のデバフ', 'debuff': 'デバフ', 'Debuffs set': '指定したデバフ', 'Free (no debuff)': 'なし（デバフなし）', 'Doubled element': '2つになる属性', 'Sectors from NE': '北東からの属性の並び',
  'Lit towers': '光る塔', 'Middle single, outer pair': '中央は1つ、外側は2つ', 'Set {n} variant': '{n}回目の種類', 'Aero (green)': '風（緑）', 'Earth (brown)': '土（茶）', 'Aero': '風', 'Earth': '土',
  'Left order': '左側の順番', 'Right order': '右側の順番',

  // ---- What can't happen
  "Can't happen: {x}": '成り立たない設定：{x}',
  '{who} all want {x}, but only one player gets it.': '{who}が全員{x}を選んでいますが、1人だけです。',
  '{who} all want {x}, but only {n} players get it.': '{who}が全員{x}を選んでいますが、{n}人までです。',
  'number {n}': '{n}番', 'no debuff': '「デバフなし」', 'to be first in line': '1番目', 'to be second in line': '2番目', 'to be third in line': '3番目',
  '{who} can never carry Accretion, which only ever goes to one healer and one DPS.': '{who}に[Accretion]は付きません。付くのはヒーラー1人とDPS1人です。',
  '{who} both want Accretion, but only one healer gets it.': '{who}の両方に[Accretion]が指定されていますが、ヒーラーは1人だけです。',
  '{who} all want Accretion, but only one DPS gets it.': '{who}の全員に[Accretion]が指定されていますが、DPSは1人だけです。',
  '{who} both refuse Accretion, but one healer always has it.': '{who}の両方が[Accretion]なしになっていますが、ヒーラーの1人には必ず付きます。',
  '{who} all refuse Accretion, but one DPS always has it.': '{who}の全員が[Accretion]なしになっていますが、DPSの1人には必ず付きます。',
  "these line and Accretion choices can't all happen in one run.": '線の順番と[Accretion]の指定が、同時には成り立ちません。',

  // ---- What the host has set, as a guest reads it: "Name: value", where a plain number is FluffySim's own count.
  'Anchor role': '頭割りの対象', 'Ave maria': '[Ave Maria]（見る）', 'Bait role': '[Umbra Smash]の誘導役', 'Bait tank': '誘導役のタンク', 'Blue': '青い鏡', 'Boss spot': 'ボスを持つ位置',
  'Centre points east': '中央の三角形が東向き', 'Chaos cast{n} real': '[Chaos]（{n}回目）がホント', 'Exdeath cast{n} real': '[Exdeath]（{n}回目）がホント', 'Exdeath cast{n}': '[Exdeath]（{n}回目）',
  'Clockwise mask': '時計回りにする砂時計', 'Corner': '最後の安置', 'Dark first': '闇の翼が先', 'Debuff': 'デバフ', 'Double order': '2つになる属性', 'Dps confused': 'DPSが混乱', 'Dps ice': 'DPSがブリザガ',
  'Dps identical': 'DPSの矢印が同じ', 'Dps spread first': '1回目はDPSが散開', 'Dps spread second': '2回目はDPSが散開', 'Dps stack role': 'DPSの頭割り', 'Dps tethered': 'DPSに線', 'East second': '2番目の塔が東', 'East wing': '翼が東側',
  'Exact pattern': 'パターンの直接指定', 'Fire corner': '炎のクリスタルの位置', 'Fire first': '炎が先', 'Fire lie': '[Fire III]がウソ', 'Fire mask': '炎の線', 'Fire stack markers': '炎が頭割り', 'Fire{n} lie': '[Fire III]（{n}回目）がウソ',
  'Fire{n} stack markers': '炎（{n}回目）が頭割り', 'First cleave east': '1回目の半面攻撃が東', 'Gaze sector': '視線の方角', 'Ice lie': '[Blizzard III]がウソ', 'Ice{n} lie': '[Blizzard III]（{n}回目）がウソ', 'Initial axis': '最初に光る方向',
  'Line ne sw': '北東－南西の列', 'Line nw se': '北西－南東の列', 'Line number': '線の順番', 'Ne sw first': '北東－南西の列が先', 'North orb first': '北の光の玉が先', 'Number': '番号', 'Oracle sector': '[Oracle of Darkness]の移動先',
  'Player fire': '自分の線が炎', 'Position index': '最初の安置', 'Practice assignment': '自分の担当', 'Practice role': '担当を決める枠', 'Practice water': '自分の[Dark Water III]', 'Puddle pair': '床を誘導する人', 'Relative north': '北とする方角',
  'Rotation clockwise': '時計回り', 'Second cleave east': '2回目の半面攻撃が東', 'Sector order': '北東からの属性の並び', 'Set{n}': '{n}回目の種類', 'Slow northwest': '遅い砂時計が北西＋南東', 'Spirit target': '[Spirit Taker]の対象',
  'Start quadrant': '開始する方角', 'Start spot': '最初の分身', 'Stillness': '[Twin Stillness]が先', 'Stones on supports': '[Frigid Stone]の対象がTH', 'Support lockon': 'THのマーカー', '0x2CC': '円範囲', '0x2CD': '扇範囲', 'Support stack role': 'THの頭割り',
  'Swap practice': '入れ替わりの練習', 'Tether pattern': '線の形', 'Tether permutation': '線の付く順番', 'Thunder lie': '[Thunder III]がウソ', 'Thunder{n} lie': '[Thunder III]（{n}回目）がウソ', 'Thunder plan': '[Thunder III]の受け方', 'Thunder set{n}': '[Thunder III]（{n}回目）',
  'MtInvulnsBoth': 'MTが2発とも無敵', 'OtInvulnsBoth': 'STが2発とも無敵', 'ShareMtFirst': '分け合う：MTが先', 'ShareOtFirst': '分け合う：STが先', 'Tower rendering': '塔の表示', 'Native': 'ゲームと同じ',
  'Water adjustment': '[Dark Water III]の調整', 'Water permutation': '[Dark Water III]の割り当て', 'Wind clockwise of fire': '風が炎の時計回り側', 'Wings cleave left': '翼が左側',
  'Line{n}_{m}_{v}': '{n} - {m} - {v}',
};
