// js/grammar-meta.js — what the grammar drills need to know about each pattern of the
// book that its own notation does not say machine-readably. Pure data, keyed
// `<lessonId>:<pattern index>` (data/book/grammar.json patterns[] order): label (the
// pattern as a learner names it, 〜がち); core (its surfaces as the example sentences
// print them, longest first when one contains another — a cloze blanks the longest
// found, an ordering keeps it inside the chunks; tested against every example, each
// surface occurs in at least one); takes (what the book's 接続 says goes before it, as
// TAG_LABEL tags; [] leaves it out of the connection drill); tail (the pattern as that
// drill prints it after the blank, default core[0]); not (forms 接続 leaves out but
// everyday Japanese allows, 言われたまま/増えた一方で — never a wrong answer). The
// book's connection text is what the drill shows after an answer; tags only ask.
// `connection` (v109) fills patterns whose book form alone prints it.

export const TAG_LABEL = Object.freeze({
  Vru: { jp: 'Vる', vi: 'thể từ điển' },
  Vta: { jp: 'Vた', vi: 'thể quá khứ' },
  Vnai: { jp: 'Vない', vi: 'thể phủ định' },
  VnaiStem: { jp: 'Vない → bỏ ない', vi: 'như 行か-, せ-' },
  Vte: { jp: 'Vて', vi: 'thể て' },
  Vteiru: { jp: 'Vている', vi: 'đang / trạng thái' },
  Vmasu: { jp: 'Vます → bỏ ます', vi: 'như 行き-, 食べ-' },
  Vba: { jp: 'Vば', vi: 'thể điều kiện' },
  Vyou: { jp: 'Vよう', vi: 'thể ý chí' },
  N: { jp: 'N', vi: 'danh từ' },
  Nno: { jp: 'Nの', vi: 'danh từ + の' },
  Ai: { jp: 'Aい', vi: 'tính từ い' },
  Astem: { jp: 'Aい → bỏ い', vi: 'như さびし-, 安-' },
  Akute: { jp: 'Aくて', vi: 'tính từ い thể て' },
  nana: { jp: 'naな', vi: 'tính từ な + な' },
  nade: { jp: 'naで', vi: 'tính từ な + で' },
  naStem: { jp: 'na', vi: 'tính từ な, bỏ な' },
});

// Plain forms (普通形): a pattern that takes them takes the whole family.
const PLAIN = ['Vru', 'Vta', 'Vnai', 'Ai', 'nana'];

/* eslint-disable quote-props */
export const PATTERN_META = Object.freeze({
  'g1d1:0': { label: '〜げ', core: ['げ'], takes: ['Astem', 'naStem'], not: ['Vmasu'] },
  'g1d1:1': { label: '〜がち', core: ['がち'], takes: ['N', 'Vmasu'] },
  'g1d1:2': { label: '〜っぽい', core: ['っぽい', 'っぽく'], takes: ['N', 'Vmasu', 'Astem'], tail: 'っぽい', not: ['Vru', 'Vta', 'Vnai', 'Ai'] },
  'g1d1:3': { label: '〜気味', core: ['気味'], takes: ['N', 'Vmasu'] },
  'g1d2:0': { label: '〜ものなら', core: ['ものなら', 'もんなら'], takes: ['Vru'], not: ['Vyou'] },
  'g1d2:1': { label: '〜ものだから', core: ['ものですから', 'ものだから', 'もんだから'], takes: PLAIN, tail: 'ものだから' },
  'g1d2:2': { label: '〜もの／もん', core: ['もん', 'もの'], takes: [] },
  'g1d2:3': { label: '〜ものの', core: ['ものの'], takes: PLAIN },
  'g1d3:0': { label: 'Nはもとより', core: ['はもとより'], takes: ['N'] },
  'g1d3:1': { label: 'Nはともかく', core: ['はともかくとして', 'はともかく'], takes: ['N'] },
  'g1d3:2': { label: '〜はまだしも', core: ['はまだしも', 'ならまだしも'], takes: ['N'], tail: 'はまだしも' },
  'g1d3:3': { label: 'N抜きで', core: ['抜きにして', '抜きに', '抜きで'], takes: ['N'] },
  'g1d4:0': { label: '〜てたまらない', core: ['たまらない'], takes: ['Akute', 'nade'], not: ['Vte'] },
  'g1d4:1': { label: '〜て仕方がない', core: ['仕方がない', 'しょうがない'], takes: ['Akute', 'nade', 'Vte'] },
  'g1d4:2': { label: '〜てかなわない', core: ['かなわない'], takes: ['Akute', 'nade'], not: ['Vte'] },
  'g1d4:3': { label: '〜てならない', core: ['ならない'], takes: ['Akute', 'nade', 'Vte'] },
  'g1d5:0': { label: '〜ないことはない', core: ['ことはない'], takes: ['Vnai'], not: ['Vru', 'Vta', 'Ai', 'nana', 'Vteiru'] },
  'g1d5:1': { label: '〜ないこともない', core: ['こともない'], takes: ['Vnai'], not: ['Vru', 'Vta', 'Ai', 'nana', 'Vteiru'] },
  'g1d5:2': { label: '〜ないではいられない', core: ['ないではいられなかった', 'ないではいられない'], takes: ['VnaiStem'], tail: 'ないではいられない' },
  'g1d5:3': { label: '〜ずにはいられない', core: ['ずにはいられない'], takes: ['VnaiStem'] },
  'g1d6:0': { label: '〜ねばならない', core: ['ねばならない'], takes: ['VnaiStem'] },
  'g1d6:1': { label: '〜てはならない', core: ['てはならない', 'てはなりません'], takes: [] },
  'g1d6:2': { label: '〜ていられない', core: ['てられない', 'てらんない'], takes: [] },
  'g1d6:3': { label: '〜てばかりはいられない', core: ['ばかりはいられない'], takes: ['Vte'] },
  'g2d1:0': { label: '〜かいがあって', core: ['かいがあった', 'かいあって'], takes: ['Nno', 'Vru', 'Vta'], tail: 'かいがあって' },
  'g2d1:1': { label: '〜かいもなく', core: ['かいもなく', 'かいがなかった'], takes: ['Nno', 'Vta'], tail: 'かいもなく', not: ['Vru'] },
  'g2d1:2': { label: '〜がい', core: ['がい'], takes: ['Vmasu'] },
  'g2d1:3': { label: '〜てまで', core: ['てまで'], takes: ['Vte'], tail: 'まで', not: ['N', 'Nno', 'Vru', 'Vta', 'Ai', 'nana', 'Akute'] },
  'g2d2:0': { label: '〜かける／かけの', core: ['かけの', 'かけて', 'かけた'], takes: ['Vmasu'], tail: 'かける' },
  'g2d2:1': { label: '〜切る', core: ['切った'], takes: ['Vmasu'], tail: '切る' },
  'g2d2:2': { label: '〜うる／える', core: ['ありえる', 'うる'], takes: ['Vmasu'], tail: 'うる' },
  'g2d2:3': { label: '〜抜く', core: ['抜いた', '抜く'], takes: ['Vmasu'], tail: '抜く' },
  'g2d3:0': { label: '〜うちに', core: ['うちに'], takes: ['Vnai', 'Ai', 'nana', 'Nno'], not: ['Vru', 'Vteiru'] },
  'g2d3:1': { label: '〜か〜ないかのうちに', core: ['かのうちに'], takes: [] },
  'g2d3:2': { label: '〜限り', core: ['限り'], takes: ['Vru', 'Vnai', 'Vta'] },
  'g2d3:3': { label: 'Nに限り／に限って', core: ['に限らず', 'に限って', 'に限り'], takes: ['N'], tail: 'に限り' },
  'g2d4:0': { label: 'Nさえ〜ば', core: ['さえ'], takes: ['N', 'Vmasu'], tail: 'さえ（〜ば）', not: ['Vte', 'Nno'] },
  'g2d4:1': { label: '〜からこそ', core: ['からこそ', 'ばこそ'], takes: ['Vru', 'Vta', 'Vnai', 'Ai'], tail: 'からこそ' },
  'g2d4:2': { label: '〜てこそ', core: ['こそ'], takes: ['Vte'], not: ['N', 'Vba'] },
  'g2d4:3': { label: '〜ばかりだ', core: ['ばかりだ', 'のみだ'], takes: ['Vru'], tail: 'ばかりだ', not: ['Vta', 'Vte'] },
  'g2d5:0': { label: 'Nにしたら／にすれば', core: ['にしたら', 'にすれば'], takes: ['N'], tail: 'にしたら' },
  'g2d5:1': { label: '〜としたら／とすれば', core: ['としたら', 'とすれば'], takes: ['Vru', 'Vta', 'Ai'], tail: 'としたら', not: ['N'] },
  'g2d5:2': { label: '〜としても', core: ['としても', 'にしても'], takes: ['Vru', 'Vta', 'Ai'], tail: 'としても', not: ['N'] },
  'g2d5:3': { label: 'N₁をN₂として', core: ['として', 'とする', 'とした'], takes: ['N'], not: ['Vru', 'Vta', 'Vnai', 'Ai', 'Vyou'] },
  'g2d6:0': { label: '〜とともに', core: ['とともに'], takes: ['N', 'Vru'], not: ['Ai'] },
  'g2d6:1': { label: '〜にともなって', core: ['にともなって', 'にともない'], takes: ['N'] },
  'g2d6:2': { label: '〜につれて', core: ['につれて'], takes: ['N', 'Vru'] },
  'g2d6:3': { label: '〜にしたがって', core: ['にしたがって', 'にしたがい'], takes: ['N', 'Vru'] },
  'g3d1:0': { label: '〜とおり／どおり', core: ['とおりに', 'とおり'], takes: ['Vru', 'Vta', 'Nno'], tail: 'とおり' },
  'g3d1:1': { label: '〜まま（に）', core: ['ままに', 'まま'], takes: ['Vru'], tail: 'まま', not: ['Vta', 'Vnai', 'Nno', 'Ai', 'nana'] },
  'g3d1:2': { label: '〜ことに', core: ['ことに'], takes: ['Vta', 'Ai', 'nana'] },
  'g3d1:3': { label: '〜あまり', core: ['あまり'], takes: ['Nno', 'Vru', 'nana'], not: ['Vta'] },
  'g3d2:0': { label: '〜わけだ', core: ['わけだ'], takes: PLAIN },
  'g3d2:1': { label: '〜わけではない', core: ['わけではない', 'わけでもない'], takes: PLAIN, tail: 'わけではない' },
  'g3d2:2': { label: '〜わけがない', core: ['わけがない', 'わけはない'], takes: PLAIN, tail: 'わけがない' },
  'g3d2:3': { label: '〜わけにはいかない', core: ['わけにはいかない', 'わけにもいかない'], takes: ['Vru', 'Vnai'], tail: 'わけにはいかない' },
  'g3d3:0': { label: '〜たとたん', core: ['とたんに', 'とたん'], takes: ['Vta'], tail: 'とたん' },
  'g3d3:1': { label: '〜あげく', core: ['あげくに', 'あげく'], takes: ['Vta', 'Nno'], tail: 'あげく' },
  'g3d3:2': { label: '〜末（に）', core: ['末に', '末'], takes: ['Vta', 'Nno'], tail: '末' },
  'g3d3:3': { label: '〜たかと思ったら', core: ['かと思ったら'], takes: ['Vta'], not: ['Vru', 'Vnai', 'Ai', 'N', 'Nno', 'Vyou'] },
  'g3d4:0': { label: '〜ところ（を）', core: ['ところです', 'ところ'], takes: ['Ai', 'Nno', 'Vta'], tail: 'ところ', not: ['Vru', 'Vnai', 'nana', 'Vteiru'] },
  'g3d4:1': { label: '〜たところ', core: ['ところ'], takes: ['Vta'], not: ['Vru', 'Vnai', 'nana', 'Vteiru'] },
  'g3d4:2': { label: '〜どころではない', core: ['どころではなかった', 'どころではない'], takes: ['N', 'Vru'], tail: 'どころではない', not: ['Ai'] },
  'g3d4:3': { label: '〜どころか', core: ['どころか'], takes: ['N', 'Vru', 'nana', 'Ai'], not: ['Vta', 'Vnai'] },
  'g3d5:0': { label: 'Nだらけ', core: ['だらけ'], takes: ['N'] },
  'g3d5:1': { label: '〜たきり', core: ['きり'], takes: ['Vta'], not: ['N', 'Vmasu'] },
  'g3d5:2': { label: '〜っぱなし', core: ['っぱなし'], takes: ['Vmasu'] },
  'g3d6:0': { label: 'Nに反して', core: ['に反して'], takes: ['N'] },
  'g3d6:1': { label: '〜反面', core: ['反面'], takes: ['Ai', 'nana', 'Vru'], not: ['Vta', 'Vnai'] },
  'g3d6:2': { label: '〜一方（で）', core: ['一方'], takes: ['Ai', 'nana', 'Vru'], not: ['Vta', 'Vnai'] },
  'g3d6:3': { label: 'Vる一方だ', core: ['一方だ'], takes: ['Vru'] },
  'g4d1:0': { label: '〜上（に）', core: ['上に'], takes: ['Vru', 'Vta', 'Ai', 'nana'] },
  'g4d1:1': { label: '〜上で／Nの上', core: ['上で', 'の上'], takes: ['Vta', 'Nno'], tail: '上で', not: ['Vru'] },
  'g4d1:2': { label: '〜上は', core: ['上は'], takes: ['Vru', 'Vta'] },
  'g4d1:3': { label: 'Nの上では／N上は', core: ['の上では', '上は'], takes: [] },
  'g4d2:0': { label: 'N向け／N向き', core: ['向けの', '向け', '向き'], takes: ['N'], tail: '向け' },
  'g4d2:1': { label: 'N次第', core: ['次第で', '次第だ'], takes: ['N'], tail: '次第で' },
  'g4d2:2': { label: 'Vます次第', core: ['次第'], takes: ['Vmasu'] },
  'g4d2:3': { label: '〜次第です', core: ['次第です'], takes: ['Vru', 'Vta'] },
  'g4d3:0': { label: 'Nにこたえて', core: ['にこたえて', 'にこたえ'], takes: ['N'], tail: 'にこたえて' },
  'g4d3:1': { label: 'Nに対して', core: ['に対して', 'に対し'], takes: ['N'], tail: 'に対して' },
  'g4d3:2': { label: 'Nにより／による', core: ['により', 'による'], takes: ['N'], tail: 'により' },
  'g4d3:3': { label: 'Nにかかわって', core: ['にかかわって', 'にかかわる'], takes: ['N'], tail: 'にかかわって' },
  'g4d4:0': { label: '〜ながら（も）', core: ['ながらも', 'ながら'], takes: ['Vmasu', 'Ai', 'N'], tail: 'ながら', not: ['Vnai'] },
  'g4d4:1': { label: '〜つつ（も）', core: ['つつ'], takes: ['Vmasu'] },
  'g4d4:2': { label: '〜つつ', core: ['つつ'], takes: ['Vmasu'] },
  'g4d4:3': { label: '〜つつある', core: ['つつある'], takes: ['Vmasu'] },
  'g4d4:4': { label: '〜くせして', core: ['くせして'], takes: ['Vru', 'Vta', 'Vnai', 'Ai', 'nana', 'Nno'] },
  'g4d5:0': { label: '〜べきだ／べきではない', core: ['べきではなかった', 'べきではない', 'べきだった'], takes: ['Vru'], tail: 'べきだ' },
  'g4d5:1': { label: '〜ざるをえない', core: ['ざるをえない'], takes: ['VnaiStem'] },
  'g4d5:2': { label: '〜ことになっている', core: ['ことになっている'], takes: ['Vru', 'Vnai'] },
  'g4d5:3': { label: '〜にすぎない', core: ['にすぎない'], takes: ['N', 'Vru', 'Vta', 'Vnai', 'Ai'] },
  'g4d6:0': { label: '〜にあたって', core: ['にあたっては', 'にあたって', 'にあたり'], takes: ['N', 'Vru'], tail: 'にあたって' },
  'g4d6:1': { label: 'Nに沿って', core: ['に沿って', 'に沿った'], takes: ['N'], tail: 'に沿って' },
  'g4d6:2': { label: '〜に先立って', core: ['に先立って', 'に先立ち'], takes: ['N', 'Vru'], tail: 'に先立って' },
  'g4d6:3': { label: 'Nにわたって', core: ['にわたって', 'にわたり'], takes: ['N'], tail: 'にわたって' },
  'g5d1:0': { label: '〜っこない', core: ['っこない'], takes: ['Vmasu'] },
  'g5d1:1': { label: '〜かねない', core: ['かねない'], takes: ['Vmasu'] },
  'g5d1:2': { label: '〜かねる', core: ['かねます'], takes: ['Vmasu'], tail: 'かねる' },
  'g5d1:3': { label: '〜がたい', core: ['がたい'], takes: ['Vmasu'] },
  'g5d2:0': { label: '〜ことから', core: ['ことから'], takes: ['Vru', 'Vta', 'Ai', 'nana'] },
  'g5d2:1': { label: 'Nのことだから', core: ['のことだから'], takes: ['N'] },
  'g5d2:2': { label: '〜ことなく', core: ['ことなく'], takes: ['Vru'] },
  'g5d2:3': { label: '〜ないことには', core: ['ことには'], takes: ['Vnai'], not: ['Vru'] },
  'g5d3:0': { label: '〜て当然だ', core: ['当然だ', '当たり前だ'], takes: ['Vte', 'Akute', 'nade'], tail: '当然だ' },
  'g5d3:1': { label: '〜のももっともだ', core: ['ももっともな', 'ももっともだ', 'はもっともだ'], takes: [] },
  'g5d3:2': { label: '〜も同然だ', core: ['同然だ'], takes: [] },
  'g5d3:3': { label: '〜だけましだ', core: ['だけましだ'], takes: ['Vru', 'Vta', 'Vnai', 'Ai', 'nana'] },
  'g5d4:0': { label: '〜だけあって／だけに', core: ['だけのことはある', 'だけあって', 'だけに'], takes: PLAIN, tail: 'だけあって' },
  'g5d4:1': { label: '〜ばかりか／ばかりでなく', core: ['ばかりでなく', 'ばかりか'], takes: PLAIN, tail: 'ばかりか' },
  'g5d4:2': { label: '〜ばかりに', core: ['ばかりに'], takes: PLAIN },
  'g5d4:3': { label: '〜のみならず', core: ['のみならず', 'のみか'], takes: [] },
  'g5d5:0': { label: 'Vようではないか', core: ['ではないか', 'じゃないか'], takes: ['Vyou'], tail: 'ではないか', not: ['N', 'Vru', 'Vta', 'Vnai', 'Ai'] },
  'g5d5:1': { label: 'Vますようがない', core: ['ようがない', 'ようもない'], takes: ['Vmasu'], tail: 'ようがない' },
  'g5d5:2': { label: '〜かのようだ', core: ['かのように', 'かのようだ'], takes: ['Vru', 'Vta', 'Ai'], tail: 'かのようだ', not: ['N'] },
  'g5d5:3': { label: 'Vますそうにない', core: ['そうにない', 'そうもない'], takes: ['Vmasu'], tail: 'そうにない' },
  'g5d6:0': { label: '〜に際して', core: ['に際しては', 'に際し'], takes: ['N', 'Vru'], tail: 'に際して' },
  'g5d6:1': { label: 'Nに基づいて', core: ['に基づいて', 'に基づき'], takes: ['N'], tail: 'に基づいて' },
  'g5d6:2': { label: 'Nに応じて', core: ['に応じて', 'に応じた'], takes: ['N'], tail: 'に応じて' },
  'g5d6:3': { label: 'Nの下で', core: ['の下で', 'の下'], takes: ['N'], tail: 'の下で' },
  'g6d1:0': { label: '〜以来', core: ['以来'], takes: ['Vte', 'N'] },
  'g6d1:1': { label: '〜以上（は）', core: ['以上'], takes: ['Vru', 'Vta'] },
  'g6d1:2': { label: '〜からには', core: ['からには', 'からは'], takes: ['Vru', 'Vta'], tail: 'からには' },
  'g6d1:3': { label: '〜折（に）', core: ['折には', '折に'], takes: ['Vru', 'Vta', 'Nno'], tail: '折に' },
  'g6d2:0': { label: 'Nから言うと', core: ['から言うと', 'から言えば'], takes: ['N'], tail: 'から言うと' },
  'g6d2:1': { label: 'Nからすると', core: ['からすると'], takes: ['N'] },
  'g6d2:2': { label: 'Nからして', core: ['からして'], takes: ['N'] },
  'g6d2:3': { label: 'Nから見ると', core: ['から見ると'], takes: ['N'] },
  'g6d3:0': { label: '〜からといって', core: ['からといって'], takes: ['Vru', 'Vta', 'Vnai', 'Vteiru', 'Ai'] },
  'g6d3:1': { label: 'Vてからでないと', core: ['からでないと', 'からでなければ'], takes: ['Vte'], tail: 'からでないと' },
  'g6d3:2': { label: 'N₁からN₂にかけて', core: ['にかけて'], takes: ['N'] },
  'g6d3:3': { label: 'Nにかけては', core: ['にかけては'], takes: ['N'] },
  'g6d4:0': { label: '〜とか（伝聞）', core: ['とか'], takes: [] },
  'g6d4:1': { label: 'Vるまい（意志）', core: ['まい'], takes: ['Vru'], not: ['VnaiStem', 'Vmasu'] },
  'g6d4:2': { label: '〜まい（推量）', core: ['まいか', 'まい'], takes: ['Vru'], tail: 'まい', not: ['VnaiStem', 'Vmasu'] },
  'g6d4:3': { label: 'Vようか〜まいか', core: ['まいか'], takes: [] },
  'g6d5:0': { label: '〜に決まっている／に違いない', core: ['に決まっている', 'に違いない', 'に相違ない'], takes: ['Vru', 'Vta', 'N'], tail: 'に違いない' },
  'g6d5:1': { label: '〜とは限らない', core: ['とは限らない'], takes: ['Vru', 'Vta', 'Vnai', 'Ai'] },
  'g6d5:2': { label: 'Vる（より）ほかない', core: ['ほかない'], takes: ['Vru'] },
  'g6d5:3': { label: 'Nにほかならない', core: ['にほかならない'], takes: ['N'] },
  'g6d6:0': { label: 'Nをはじめ', core: ['をはじめとして', 'をはじめ'], takes: ['N'], tail: 'をはじめ' },
  'g6d6:1': { label: 'Nをめぐって', core: ['をめぐって', 'をめぐる'], takes: ['N'], tail: 'をめぐって' },
  'g6d6:2': { label: 'Nにおいて', core: ['における', 'において'], takes: ['N'], tail: 'において' },
  'g6d6:3': { label: 'Nにて', core: ['にて'], takes: ['N'] },
  'g7d1:0': { label: '〜もかまわず', core: ['もかまわず'], takes: ['N'], connection: 'Nも／Vるのも＋かまわず' },
  'g7d1:1': { label: '〜にもかかわらず', core: ['にもかかわらず'], takes: ['N', 'Vta', 'Vru'], connection: '普通形にも＋かかわらず' },
  'g7d1:2': { label: '〜にかかわらず', core: ['にかかわらず'], takes: ['N'], not: ['Vru', 'Vnai', 'Ai'], connection: 'Vる・Vない／Aい／N＋にかかわらず' },
  'g7d1:3': { label: 'Nを問わず', core: ['を問わず'], takes: ['N'], not: ['Vru', 'Vnai'], connection: 'Nを問わず' },
  'g7d2:0': { label: '〜やら〜やら', core: ['やら'], takes: [] },
  'g7d2:1': { label: '〜につけ', core: ['につけ'], takes: ['Vru', 'Ai'] },
  'g7d2:2': { label: '〜にしろ／にせよ', core: ['にしろ', 'にせよ'], takes: ['Vru', 'Vta', 'Vnai', 'Ai'], tail: 'にしろ', not: ['N'] },
  'g7d2:3': { label: 'N₁も〜ばN₂も', core: [], takes: [] },
  'g7d3:0': { label: '〜ものだ（一般）', core: ['ものだ'], takes: ['Vru', 'Vnai', 'Ai', 'nana'], not: ['Vta'] },
  'g7d3:1': { label: '〜たいものだ（願望）', core: ['ものだ'], takes: [] },
  'g7d3:2': { label: '〜ものではない', core: ['ものではない'], takes: ['Vru'], not: ['Vta', 'Ai', 'nana'] },
  'g7d3:3': { label: '〜というものだ', core: ['というものだ'], takes: ['N', 'Vru'], not: ['Vta', 'Vnai', 'Ai'] },
  'g7d3:4': { label: '〜ものか', core: ['もんですか', 'ものか', 'もんか'], takes: ['Vru', 'Ai', 'nana'], tail: 'ものか', not: ['Vta'] },
  'g7d4:0': { label: 'Nを中心に', core: ['を中心とした', 'を中心に'], takes: ['N'], tail: 'を中心に' },
  'g7d4:1': { label: 'Nをこめて', core: ['をこめて'], takes: ['N'] },
  'g7d4:2': { label: 'Nを通じて', core: ['を通じて'], takes: ['N'] },
  'g7d4:3': { label: 'Nを頼りに', core: ['を頼りにして', 'を頼りに'], takes: ['N'], tail: 'を頼りに' },
  'g7d5:0': { label: '〜恐れがある', core: ['恐れがあります', '恐れがある'], takes: ['Vru', 'Nno'], tail: '恐れがある', not: ['Vnai', 'Vta'], connection: 'Vる／Nの＋恐れがある' },
  'g7d5:1': { label: '〜ものがある', core: ['ものがある'], takes: ['Vru', 'Ai', 'nana'], not: ['Vnai', 'Vta'], connection: 'Vる／Aい／naな＋ものがある' },
  'g7d5:2': { label: '〜ばいいというものではない', core: ['というものではない'], takes: ['Vba'], tail: 'いいというものではない', not: ['Vru', 'Vta', 'Vnai', 'Ai', 'N', 'Nno'], connection: 'Vば／Aければ／na・Nなら＋というものではない' },
  'g7d5:3': { label: 'Vないものか', core: ['ものだろうか', 'ものか'], takes: ['Vnai'], tail: 'ものか', not: ['Vta'], connection: 'Vない＋もの（だろう）か' },
  'g7d6:0': { label: 'Nをもとに', core: ['をもとにして', 'をもとに'], takes: ['N'], tail: 'をもとに' },
  'g7d6:1': { label: 'Nにつき', core: ['につき'], takes: ['N'] },
  'g7d6:2': { label: 'Nをきっかけに', core: ['を契機として', 'をきっかけに', 'を契機に'], takes: ['N'], tail: 'をきっかけに' },
  'g7d6:3': { label: '〜際（に）', core: ['際に', '際'], takes: ['Nno', 'Vta', 'Vru'], tail: '際に' },
  'g8d1:0': { label: 'それなのに', core: ['それなのに'], takes: [] },
  'g8d1:1': { label: 'それでも', core: ['それでも'], takes: [] },
  'g8d1:2': { label: 'それなら', core: ['それなら'], takes: [] },
  'g8d1:3': { label: 'それで（結果）', core: ['それで'], takes: [] },
  'g8d1:4': { label: 'それで／で（その後）', core: ['それで'], takes: [] },
  'g8d2:0': { label: 'それが', core: ['それが'], takes: [] },
  'g8d2:1': { label: 'そこで', core: ['そこで'], takes: [] },
  'g8d2:2': { label: 'そういえば', core: ['そういえば'], takes: [] },
  'g8d2:3': { label: 'それはそうと', core: ['それはそうと'], takes: [] },
  'g8d3:0': { label: 'すなわち', core: ['すなわち'], takes: [] },
  'g8d3:1': { label: 'あるいは', core: ['あるいは'], takes: [] },
  'g8d3:2': { label: 'だが', core: ['だが'], takes: [] },
  'g8d3:3': { label: 'だって', core: ['だって'], takes: [] },
  'g8d4:0': { label: 'ということは', core: ['ということは'], takes: [] },
  'g8d4:1': { label: 'というのは', core: ['というのは'], takes: [] },
  'g8d4:2': { label: 'したがって', core: ['したがって'], takes: [] },
  'g8d4:3': { label: 'ただし', core: ['ただし'], takes: [] },
  'g8d4:4': { label: 'ただ', core: ['ただ'], takes: [] },
  'g8d5:0': { label: 'もっとも', core: ['もっとも'], takes: [] },
  'g8d5:1': { label: 'なお', core: ['なお'], takes: [] },
  'g8d5:2': { label: 'さて', core: ['さて'], takes: [] },
  'g8d5:3': { label: 'すると（その後）', core: ['すると'], takes: [], connection: '文a。すると文b〈その後〉。' },
  'g8d5:4': { label: 'すると（判断）', core: ['すると'], takes: [], connection: '文a。すると文b〈判断〉。' },
  'g8d6:0': { label: '要するに', core: ['要するに'], takes: [] },
  'g8d6:1': { label: 'しかも', core: ['しかも'], takes: [] },
  'g8d6:2': { label: 'おまけに', core: ['おまけに'], takes: [] },
  'g8d6:3': { label: 'ちなみに', core: ['ちなみに'], takes: [] },
});

/**
 * Patterns a native reader would accept in each other's place in many sentences: never
 * offered as each other's wrong option (a right answer must be the only right one), and
 * set side by side in the comparison card instead.
 */
export const INTERCHANGEABLE = Object.freeze([
  ['g1d1:1', 'g1d1:2'], // 忘れがち / 忘れっぽい
  ['g1d1:1', 'g1d1:3'], // 疲れがち / 疲れ気味
  ['g1d2:1', 'g1d2:2'],
  ['g1d3:0', 'g1d3:1', 'g1d3:2'], // 車はもとより / はともかく / はまだしも自転車もない
  ['g1d3:1', 'g1d3:3'],
  ['g1d4:0', 'g1d4:1', 'g1d4:2', 'g1d4:3'],
  ['g1d5:0', 'g1d5:1'],
  ['g1d5:2', 'g1d5:3'],
  ['g1d6:0', 'g4d5:1'],
  ['g2d2:1', 'g2d2:3'],
  ['g2d4:3', 'g3d6:3'],
  ['g2d5:0', 'g2d5:1', 'g2d5:2', 'g2d5:3'],
  ['g2d6:0', 'g2d6:1', 'g2d6:2', 'g2d6:3'],
  ['g3d1:0', 'g3d1:1'], // 思うとおりに / 思うままに生きる
  ['g3d3:0', 'g3d3:3'],
  ['g3d3:1', 'g3d3:2'],
  ['g3d4:0', 'g3d4:1'],
  ['g3d6:1', 'g3d6:2'],
  ['g4d1:2', 'g4d1:3', 'g6d1:1', 'g6d1:2', 'g6d1:3'],
  ['g4d3:0', 'g4d3:1', 'g4d3:2'], // 意見にこたえて / に対して / により延長する
  ['g4d3:2', 'g4d3:3'], // 事件にかかわって / 事件により逮捕された
  ['g4d4:0', 'g4d4:1', 'g4d4:2'],
  ['g4d6:0', 'g4d6:2'], // 開発にあたって / に先立って調査する
  ['g5d1:2', 'g5d1:3'], // お引き受けしかねます / しがたい
  ['g5d4:1', 'g5d4:3'],
  ['g5d6:1', 'g5d6:2', 'g5d6:3'], // 計画に基づいて / に応じて / の下で
  ['g6d2:0', 'g6d2:1', 'g6d2:2', 'g6d2:3'],
  ['g6d4:1', 'g6d4:2', 'g6d4:3'],
  ['g6d5:0', 'g6d5:3'],
  ['g6d6:1', 'g6d6:2'], // その点をめぐって / において疑問がある
  ['g6d6:2', 'g6d6:3'],
  ['g7d1:0', 'g7d1:1'], // 雨もかまわず / 雨にもかかわらず
  ['g7d1:2', 'g7d1:3'],
  ['g7d3:0', 'g7d3:1'],
  ['g7d3:4', 'g7d5:3'],
  ['g7d6:0', 'g7d6:2'], // 失敗をもとに / を契機として発明する
  // Connectors (第8週) fall into families a native reader swaps freely: every one of a family
  // stays out of the others' blanks.
  ['g8d1:0', 'g8d1:1', 'g8d3:2', 'g8d2:0', 'g8d4:4'], // しかし: それなのに, それでも, だが, それが, ただ
  ['g8d1:3', 'g8d1:4', 'g8d4:2', 'g8d2:1', 'g8d5:3'], // だから: それで, したがって, そこで, すると
  ['g8d1:2', 'g8d5:4'], // それなら / すると（判断）
  ['g8d3:0', 'g8d6:0', 'g8d4:0', 'g8d4:2', 'g8d5:4'], // つまり: すなわち, 要するに, ということは, したがって, すると（判断）
  ['g8d4:0', 'g8d1:3', 'g8d1:4'], // ということは / それで、欠席ということですね
  ['g8d3:3', 'g8d4:1'], // だって / というのは
  ['g8d4:3', 'g8d4:4', 'g8d5:0', 'g8d5:1', 'g8d6:3'], // 補足: ただし, ただ, もっとも, なお, ちなみに
  ['g8d2:2', 'g8d2:3', 'g8d5:2'], // 話題転換: そういえば, それはそうと, さて
  ['g8d5:3', 'g8d5:4'],
  ['g8d6:1', 'g8d6:2'],
]);

/**
 * Patterns that a sentence itself lets in beside the answer: kept out of the wrong options of
 * a blank whose text before (`before`) or after (`after`) it matches.
 *   · additive patterns (ばかりか, のみならず, 上に, はもとより) read well whenever も follows:
 *     先生が嫌いなばかりに / ばかりでなく、英語も嫌いになった.
 *   · after a negative, わけではない and わけがない are both double negatives that end up
 *     saying yes: ほしくないわけではない / ほしくないわけがないけれど….
 */
export const CONTEXT_FITS = Object.freeze([
  { keys: ['g5d4:1', 'g5d4:3', 'g4d1:0', 'g1d3:0'], after: /も/u },
  { keys: ['g3d2:1', 'g3d2:2'], before: /ない$/u },
]);

/**
 * Example sentences the drills skip: misprints in the source (安いにだけに, 際にには).
 * `<key>:<example index>`. (g6d3's しゃべれるいには was a transcription slip, not a misprint:
 * the scan prints しゃべれるようにはならない, and the data now says so.)
 */
export const SKIP_EXAMPLES = Object.freeze(['g5d4:0:1', 'g7d5:0:0']);
