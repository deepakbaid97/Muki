import {
  LexiconEntry,
  LexiconKind,
  NounCorrectionRecord,
  PersonEntity,
  ProjectEntity,
  SavedPlace,
} from '../domain/types';

/**
 * Everyday English vocabulary guard:
 * Prevents fuzzy matching from ever silently rewriting ordinary English words
 * (e.g. "book" -> "Brook", "mail" -> "Neil", "prayer" -> "Priya").
 */
const COMMON_ENGLISH_WORDS = new Set([
  // Function words, pronouns, determiners, prepositions, conjunctions
  'a', 'about', 'above', 'across', 'after', 'again', 'against', 'all', 'almost', 'alone',
  'along', 'already', 'also', 'although', 'always', 'am', 'among', 'an', 'and', 'another',
  'any', 'anybody', 'anyone', 'anything', 'anyway', 'anywhere', 'are', 'around', 'as', 'at',
  'away', 'back', 'be', 'because', 'been', 'before', 'behind', 'being', 'below', 'beside',
  'between', 'beyond', 'both', 'but', 'by', 'can', 'cannot', 'could', 'did', 'do', 'does',
  'doing', 'done', 'down', 'during', 'each', 'either', 'else', 'enough', 'even', 'ever',
  'every', 'everybody', 'everyone', 'everything', 'everywhere', 'except', 'few', 'for',
  'from', 'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself',
  'him', 'himself', 'his', 'how', 'however', 'i', 'if', 'in', 'inside', 'instead', 'into',
  'is', 'it', 'its', 'itself', 'just', 'less', 'many', 'may', 'maybe', 'me', 'might', 'mine',
  'more', 'most', 'much', 'must', 'my', 'myself', 'near', 'neither', 'never', 'no', 'nobody',
  'none', 'nor', 'not', 'nothing', 'now', 'nowhere', 'of', 'off', 'often', 'on', 'once',
  'one', 'only', 'onto', 'or', 'other', 'others', 'otherwise', 'our', 'ours', 'ourselves',
  'out', 'outside', 'over', 'own', 'perhaps', 'please', 'quite', 'rather', 'really', 'same',
  'several', 'shall', 'she', 'should', 'since', 'so', 'some', 'somebody', 'someone',
  'something', 'somewhere', 'still', 'such', 'than', 'that', 'the', 'their', 'theirs',
  'them', 'themselves', 'then', 'there', 'therefore', 'these', 'they', 'this', 'those',
  'though', 'through', 'throughout', 'thus', 'till', 'to', 'together', 'too', 'toward',
  'towards', 'under', 'unless', 'until', 'up', 'upon', 'us', 'very', 'was', 'we', 'well',
  'were', 'what', 'whatever', 'when', 'where', 'whereas', 'wherever', 'whether', 'which',
  'while', 'who', 'whoever', 'whom', 'whose', 'why', 'will', 'with', 'within', 'without',
  'would', 'yes', 'yet', 'you', 'your', 'yours', 'yourself', 'yourselves',

  // Common verbs
  'accept', 'add', 'agree', 'allow', 'answer', 'appear', 'apply', 'arrange', 'arrive', 'ask',
  'attend', 'avoid', 'become', 'begin', 'believe', 'bring', 'build', 'buy', 'call', 'cancel',
  'carry', 'catch', 'change', 'check', 'choose', 'clean', 'clear', 'close', 'collect', 'come',
  'commit', 'compare', 'complete', 'confirm', 'connect', 'consider', 'continue', 'cook',
  'copy', 'correct', 'cost', 'count', 'cover', 'create', 'cut', 'deal', 'decide', 'delete',
  'deliver', 'deploy', 'describe', 'design', 'develop', 'discuss', 'download', 'draft',
  'draw', 'drink', 'drive', 'drop', 'eat', 'edit', 'email', 'enable', 'end', 'enjoy', 'enter',
  'expect', 'explain', 'explore', 'export', 'fail', 'fall', 'feel', 'fetch', 'fill', 'find',
  'finish', 'fix', 'fly', 'focus', 'follow', 'forget', 'forward', 'get', 'give', 'go', 'grab',
  'grow', 'handle', 'happen', 'hear', 'help', 'hide', 'hit', 'hold', 'hope', 'imagine',
  'import', 'improve', 'include', 'increase', 'inform', 'install', 'invite', 'join', 'jump',
  'keep', 'know', 'launch', 'lead', 'learn', 'leave', 'lend', 'let', 'like', 'link', 'listen',
  'live', 'load', 'lock', 'log', 'look', 'lose', 'love', 'mail', 'make', 'manage', 'mark',
  'match', 'matter', 'mean', 'measure', 'meet', 'mention', 'merge', 'miss', 'move', 'name',
  'need', 'note', 'notice', 'offer', 'open', 'order', 'organize', 'pack', 'park', 'pass',
  'pay', 'perform', 'pick', 'place', 'plan', 'play', 'point', 'post', 'postpone', 'prepare',
  'present', 'press', 'prevent', 'print', 'process', 'produce', 'promise', 'protect', 'prove',
  'provide', 'publish', 'pull', 'purchase', 'push', 'put', 'reach', 'read', 'realize',
  'receive', 'record', 'reduce', 'refer', 'refresh', 'register', 'reject', 'release', 'remain',
  'remember', 'remind', 'remove', 'rename', 'repair', 'repeat', 'replace', 'reply', 'report',
  'request', 'require', 'research', 'reset', 'resolve', 'respond', 'rest', 'restore', 'return',
  'review', 'revise', 'ride', 'ring', 'rise', 'run', 'save', 'say', 'scan', 'schedule',
  'search', 'see', 'seem', 'select', 'sell', 'send', 'serve', 'set', 'settle', 'share',
  'ship', 'shop', 'show', 'shut', 'sign', 'sit', 'sleep', 'solve', 'sort', 'sound', 'speak',
  'spend', 'split', 'stand', 'start', 'state', 'stay', 'step', 'stick', 'stop', 'store',
  'study', 'submit', 'suggest', 'support', 'switch', 'sync', 'take', 'talk', 'teach', 'tell',
  'test', 'text', 'thank', 'thanks', 'think', 'throw', 'tie', 'touch', 'track', 'trade',
  'train', 'travel', 'treat', 'try', 'turn', 'type', 'understand', 'undo', 'unlock', 'unpack',
  'update', 'upgrade', 'upload', 'use', 'verify', 'view', 'visit', 'wait', 'wake', 'walk',
  'want', 'warn', 'wash', 'watch', 'wear', 'welcome', 'win', 'wish', 'wonder', 'work',
  'worry', 'write',

  // Common nouns, time words, adjectives, adverbs (including words easily confused with names)
  'account', 'action', 'address', 'afternoon', 'agenda', 'air', 'airport', 'alarm', 'alert',
  'amount', 'animal', 'app', 'apple', 'appointment', 'april', 'area', 'arm', 'art', 'article',
  'audio', 'august', 'baby', 'backup', 'bad', 'bag', 'balance', 'ball', 'banana', 'band',
  'bank', 'bar', 'base', 'batch', 'bath', 'battery', 'beach', 'bean', 'bear', 'bed', 'beer',
  'bell', 'bench', 'best', 'better', 'big', 'bike', 'bill', 'bird', 'birthday', 'bit', 'black',
  'blank', 'block', 'blog', 'blue', 'board', 'boat', 'body', 'book', 'bookmark', 'boot',
  'border', 'boss', 'bottle', 'bottom', 'box', 'boy', 'brain', 'branch', 'brand', 'bread',
  'break', 'breakfast', 'bridge', 'brief', 'bright', 'brother', 'brown', 'brush', 'budget',
  'bug', 'building', 'bus', 'business', 'busy', 'butter', 'button', 'cable', 'cache', 'cafe',
  'cake', 'calendar', 'calm', 'camera', 'camp', 'car', 'card', 'care', 'carpet', 'case',
  'cash', 'cat', 'category', 'cause', 'ceiling', 'cell', 'center', 'centre', 'chair', 'chance',
  'channel', 'chapter', 'charge', 'charger', 'chart', 'chat', 'cheap', 'cheese', 'chef',
  'chicken', 'child', 'children', 'chip', 'choice', 'church', 'circle', 'city', 'claim',
  'class', 'classic', 'client', 'clinic', 'clock', 'cloth', 'clothes', 'cloud', 'club',
  'coach', 'coat', 'code', 'coffee', 'coin', 'cold', 'college', 'color', 'colour', 'column',
  'comment', 'common', 'company', 'computer', 'concept', 'concern', 'concert', 'condition',
  'config', 'contact', 'content', 'context', 'contract', 'control', 'cookie', 'cool', 'corner',
  'couch', 'country', 'couple', 'course', 'court', 'cousin', 'cream', 'credit', 'crew',
  'cross', 'crowd', 'cup', 'currency', 'current', 'cursor', 'custom', 'customer', 'cycle',
  'dad', 'daily', 'damage', 'dance', 'dark', 'data', 'database', 'date', 'daughter', 'day',
  'dead', 'deadline', 'deal', 'dear', 'debt', 'december', 'decision', 'deck', 'deep',
  'default', 'degree', 'delay', 'demo', 'dental', 'dentist', 'department', 'desk', 'desktop',
  'detail', 'device', 'dialog', 'diary', 'dictionary', 'diet', 'diff', 'difference',
  'different', 'difficult', 'dinner', 'direct', 'direction', 'directory', 'dirty', 'discount',
  'dish', 'disk', 'display', 'distance', 'doc', 'docs', 'doctor', 'document', 'dog', 'dollar',
  'domain', 'door', 'double', 'doubt', 'dozen', 'draft', 'drama', 'drawer', 'dream', 'dress',
  'driver', 'drug', 'dry', 'due', 'duty', 'ear', 'early', 'earth', 'east', 'easy', 'edge',
  'editor', 'effect', 'effort', 'egg', 'eggs', 'eight', 'eighteen', 'eighty', 'electric',
  'element', 'eleven', 'emergency', 'employee', 'empty', 'energy', 'engine', 'english',
  'entry', 'envelope', 'equal', 'error', 'essay', 'evening', 'event', 'evidence', 'exact',
  'exam', 'example', 'exchange', 'exercise', 'exit', 'expense', 'experience', 'expert',
  'extra', 'eye', 'face', 'fact', 'factor', 'factory', 'fair', 'faith', 'false', 'family',
  'famous', 'fan', 'far', 'farm', 'fast', 'fat', 'father', 'fault', 'favor', 'favorite',
  'fear', 'feature', 'february', 'fee', 'feed', 'feedback', 'feet', 'female', 'fence',
  'festival', 'field', 'fifteen', 'fifth', 'fifty', 'fight', 'figure', 'file', 'film',
  'filter', 'final', 'finance', 'fine', 'finger', 'fire', 'firm', 'first', 'fish', 'fit',
  'five', 'flag', 'flat', 'flight', 'floor', 'flour', 'flow', 'flower', 'folder', 'font',
  'food', 'foot', 'football', 'force', 'forest', 'form', 'formal', 'format', 'forty', 'forum',
  'four', 'fourteen', 'fourth', 'frame', 'free', 'freedom', 'fresh', 'friday', 'fridge',
  'friend', 'front', 'fruit', 'fuel', 'full', 'fun', 'function', 'fund', 'funny', 'furniture',
  'future', 'gain', 'gallery', 'game', 'gap', 'garage', 'garbage', 'garden', 'garlic', 'gas',
  'gate', 'gear', 'general', 'gentle', 'gift', 'ginger', 'girl', 'glad', 'glass', 'glasses',
  'global', 'glove', 'goal', 'gold', 'golf', 'good', 'goods', 'government', 'grace', 'grade',
  'grain', 'gram', 'grand', 'grant', 'graph', 'grass', 'gray', 'great', 'green', 'grey',
  'grocery', 'groceries', 'ground', 'group', 'growth', 'guard', 'guess', 'guest', 'guide',
  'guitar', 'gym', 'habit', 'hair', 'half', 'hall', 'hand', 'happy', 'hard', 'hardware',
  'harm', 'hat', 'head', 'headline', 'health', 'healthy', 'heart', 'heat', 'heavy', 'height',
  'hello', 'helmet', 'herb', 'hero', 'hey', 'hi', 'high', 'highway', 'hill', 'hint', 'hire',
  'history', 'hobby', 'holiday', 'home', 'homework', 'honest', 'honey', 'hook', 'hospital',
  'host', 'hot', 'hotel', 'hour', 'house', 'huge', 'human', 'humor', 'hundred', 'hungry',
  'hurry', 'hurt', 'husband', 'ice', 'icon', 'idea', 'ideal', 'identity', 'image', 'impact',
  'important', 'inbox', 'inch', 'income', 'index', 'industry', 'info', 'information', 'initial',
  'injury', 'ink', 'inner', 'input', 'insect', 'insight', 'instance', 'instant', 'instrument',
  'insurance', 'intent', 'interest', 'interface', 'internal', 'internet', 'interview', 'intro',
  'invoice', 'iron', 'island', 'issue', 'item', 'jacket', 'jam', 'january', 'jar', 'jaw',
  'jeans', 'jet', 'job', 'joke', 'journal', 'journey', 'joy', 'judge', 'juice', 'july',
  'june', 'junior', 'junk', 'jury', 'just', 'justice', 'key', 'keyboard', 'keys', 'kid',
  'kids', 'kind', 'king', 'kitchen', 'knee', 'knife', 'knot', 'knowledge', 'lab', 'label',
  'labor', 'lack', 'ladder', 'lady', 'lake', 'lamp', 'land', 'lane', 'language', 'laptop',
  'large', 'last', 'late', 'later', 'latest', 'laugh', 'laundry', 'law', 'lawn', 'lawyer',
  'layer', 'layout', 'lazy', 'leader', 'leaf', 'league', 'leather', 'lecture', 'left', 'leg',
  'legal', 'lemon', 'length', 'lens', 'lesson', 'letter', 'level', 'library', 'license',
  'lid', 'life', 'lift', 'light', 'limit', 'line', 'linen', 'lion', 'lip', 'liquid', 'list',
  'literature', 'little', 'living', 'loan', 'lobby', 'local', 'location', 'locker', 'logic',
  'login', 'logo', 'lonely', 'long', 'loop', 'loose', 'lord', 'loss', 'lot', 'loud', 'lounge',
  'low', 'lower', 'loyal', 'luck', 'lucky', 'luggage', 'lunch', 'lung', 'luxury', 'machine',
  'mad', 'magazine', 'magic', 'magnet', 'main', 'major', 'majority', 'male', 'mall', 'mama',
  'man', 'manager', 'mango', 'manner', 'manual', 'map', 'maple', 'marble', 'march', 'margin',
  'marine', 'market', 'marriage', 'married', 'mask', 'mass', 'master', 'material', 'math',
  'matrix', 'maximum', 'meal', 'meaning', 'meat', 'mechanic', 'medal', 'media', 'medical',
  'medicine', 'medium', 'meds', 'meeting', 'member', 'memo', 'memory', 'mental', 'menu',
  'merchant', 'mercy', 'mess', 'message', 'metal', 'meter', 'method', 'metric', 'metro',
  'mic', 'microphone', 'middle', 'midnight', 'mild', 'mile', 'milk', 'mill', 'million',
  'mind', 'mineral', 'minimum', 'minor', 'mint', 'minus', 'minute', 'mirror', 'mission',
  'mistake', 'mix', 'mixture', 'mobile', 'modal', 'mode', 'model', 'modern', 'modest',
  'module', 'mom', 'moment', 'monday', 'money', 'monitor', 'monkey', 'month', 'monthly',
  'mood', 'moon', 'moral', 'morning', 'mother', 'motion', 'motor', 'mount', 'mountain',
  'mouse', 'mouth', 'movie', 'mud', 'mug', 'multiple', 'muscle', 'museum', 'music', 'mustard',
  'mutual', 'mystery', 'nail', 'narrow', 'nation', 'national', 'native', 'natural', 'nature',
  'navy', 'neat', 'necessary', 'neck', 'needle', 'negative', 'neighbor', 'neighbour',
  'nephew', 'nerve', 'nest', 'net', 'network', 'neutral', 'new', 'news', 'newspaper', 'next',
  'nice', 'niece', 'night', 'nine', 'nineteen', 'ninety', 'ninth', 'noise', 'noisy', 'noon',
  'normal', 'north', 'nose', 'notebook', 'notes', 'novel', 'november', 'number', 'nurse',
  'nut', 'oak', 'object', 'objective', 'obligation', 'ocean', 'october', 'odd', 'office',
  'officer', 'official', 'offline', 'oil', 'okay', 'old', 'olive', 'onion', 'online', 'onto',
  'opera', 'operation', 'opinion', 'opponent', 'opportunity', 'opposite', 'option', 'orange',
  'orbit', 'orchestra', 'ordinary', 'organ', 'organic', 'origin', 'original', 'other',
  'outcome', 'outdoor', 'outer', 'outfit', 'outlet', 'outline', 'output', 'oven', 'overall',
  'overdue', 'overhead', 'overlay', 'overnight', 'owner', 'oxygen', 'pace', 'package',
  'packet', 'pad', 'page', 'pain', 'paint', 'painter', 'pair', 'palace', 'pale', 'palm',
  'pan', 'panel', 'panic', 'pants', 'papa', 'paper', 'parade', 'parcel', 'parent', 'parking',
  'part', 'partial', 'partner', 'party', 'passage', 'passenger', 'passion', 'passport',
  'password', 'past', 'pasta', 'paste', 'pat', 'patch', 'path', 'patience', 'patient',
  'patio', 'pattern', 'pause', 'payment', 'peace', 'peach', 'peak', 'peanut', 'pear',
  'pearl', 'pedal', 'pen', 'penalty', 'pencil', 'pending', 'penny', 'people', 'pepper',
  'percent', 'perfect', 'period', 'permission', 'permit', 'person', 'personal', 'pet',
  'petrol', 'pharmacy', 'phase', 'phone', 'photo', 'phrase', 'physical', 'piano', 'picnic',
  'picture', 'pie', 'piece', 'pig', 'pile', 'pill', 'pillar', 'pillow', 'pilot', 'pin',
  'pine', 'pink', 'pint', 'pipe', 'pitch', 'pizza', 'plain', 'plane', 'planet', 'plant',
  'plastic', 'plate', 'platform', 'player', 'pleasant', 'pleasure', 'plenty', 'plot', 'plug',
  'plus', 'pocket', 'podcast', 'poem', 'poet', 'poetry', 'poison', 'pole', 'police',
  'policy', 'polish', 'polite', 'poll', 'pond', 'pony', 'pool', 'poor', 'pop', 'popular',
  'porch', 'pork', 'port', 'portion', 'portrait', 'pose', 'position', 'positive', 'possible',
  'postage', 'poster', 'pot', 'potato', 'potential', 'pottery', 'pouch', 'pound', 'powder',
  'power', 'practice', 'praise', 'pray', 'prayer', 'precious', 'precise', 'prefix', 'premium',
  'presence', 'president', 'pressure', 'pretty', 'previous', 'price', 'pride', 'priest',
  'primary', 'prime', 'prince', 'princess', 'principal', 'principle', 'printer', 'prior',
  'priority', 'prison', 'privacy', 'private', 'prize', 'probable', 'probably', 'problem',
  'procedure', 'product', 'profile', 'profit', 'program', 'progress', 'project', 'prompt',
  'proof', 'proper', 'property', 'proposal', 'prose', 'prospect', 'protein', 'protest',
  'protocol', 'proud', 'province', 'public', 'pudding', 'pulse', 'pump', 'pumpkin', 'punch',
  'pupil', 'puppy', 'pure', 'purple', 'purpose', 'purse', 'puzzle', 'pyramid', 'quality',
  'quantity', 'quarter', 'queen', 'query', 'question', 'queue', 'quick', 'quiet', 'quilt',
  'quit', 'quota', 'quote', 'rabbit', 'race', 'rack', 'radar', 'radio', 'radius', 'rail',
  'rain', 'rainbow', 'raise', 'rally', 'ramp', 'ranch', 'random', 'range', 'rank', 'rapid',
  'rare', 'rat', 'rate', 'ratio', 'raw', 'ray', 'razor', 'reaction', 'reader', 'reading',
  'ready', 'real', 'reality', 'realm', 'rear', 'reason', 'rebel', 'receipt', 'recent',
  'reception', 'recipe', 'record', 'recording', 'recovery', 'red', 'reference', 'reform',
  'refund', 'refusal', 'regard', 'regime', 'region', 'regular', 'relation', 'relative',
  'relax', 'relevant', 'relief', 'religion', 'rely', 'remark', 'remedy', 'reminder', 'remote',
  'rent', 'rental', 'repeat', 'replica', 'reporter', 'republic', 'rescue', 'reserve',
  'resident', 'resign', 'resist', 'resort', 'resource', 'respect', 'response', 'restaurant',
  'result', 'resume', 'retail', 'retire', 'retreat', 'revenue', 'reverse', 'reward', 'rhythm',
  'rib', 'ribbon', 'rice', 'rich', 'riddle', 'rider', 'ridge', 'rifle', 'right', 'rigid',
  'rim', 'risk', 'ritual', 'rival', 'river', 'road', 'roast', 'rob', 'robe', 'robin', 'robot',
  'rock', 'rocket', 'rod', 'role', 'roll', 'roman', 'romance', 'roof', 'rookie', 'room',
  'root', 'rope', 'rose', 'rough', 'round', 'route', 'routine', 'row', 'royal', 'rub',
  'rubber', 'ruby', 'rude', 'rug', 'ruin', 'rule', 'ruler', 'rumor', 'runner', 'rural',
  'rush', 'rust', 'sack', 'sacred', 'sad', 'saddle', 'safe', 'safety', 'sage', 'sail',
  'sailor', 'saint', 'sake', 'salad', 'salary', 'sale', 'salmon', 'salon', 'salt', 'sample',
  'sand', 'sandal', 'sandwich', 'sane', 'santa', 'satellite', 'satin', 'satisfy', 'saturday',
  'sauce', 'sausage', 'savage', 'saving', 'savings', 'saw', 'scale', 'scandal', 'scar',
  'scarf', 'scene', 'scent', 'schema', 'scheme', 'scholar', 'school', 'science', 'scissors',
  'scope', 'score', 'scout', 'scrap', 'scratch', 'screen', 'screw', 'script', 'scroll',
  'scrub', 'sea', 'seal', 'seam', 'season', 'seat', 'second', 'secondary', 'secret',
  'secretary', 'section', 'sector', 'secure', 'security', 'seed', 'segment', 'self', 'seller',
  'semester', 'seminar', 'senate', 'sender', 'senior', 'sense', 'sensor', 'sentence',
  'separate', 'september', 'sequence', 'series', 'serious', 'servant', 'server', 'service',
  'session', 'setting', 'settings', 'seven', 'seventeen', 'seventh', 'seventy', 'severe',
  'shade', 'shadow', 'shaft', 'shake', 'shallow', 'shame', 'shampoo', 'shape', 'shark',
  'sharp', 'shave', 'shed', 'sheep', 'sheet', 'shelf', 'shell', 'shelter', 'sheriff',
  'shield', 'shift', 'shine', 'shiny', 'shirt', 'shock', 'shoe', 'shoes', 'shoot', 'shopping',
  'shore', 'short', 'shortcut', 'shorts', 'shot', 'shoulder', 'shout', 'shovel', 'shower',
  'shrimp', 'shrink', 'shrug', 'shy', 'sibling', 'sick', 'side', 'sidewalk', 'siege', 'sigh',
  'sight', 'signal', 'signature', 'silence', 'silent', 'silk', 'silly', 'silver', 'similar',
  'simple', 'sin', 'sincere', 'singer', 'single', 'sink', 'sir', 'siren', 'sister', 'site',
  'situation', 'six', 'sixteen', 'sixth', 'sixty', 'size', 'skate', 'sketch', 'ski', 'skill',
  'skin', 'skip', 'skirt', 'skull', 'sky', 'slab', 'slam', 'slang', 'slap', 'slate', 'slave',
  'sled', 'sleek', 'sleeve', 'slice', 'slide', 'slides', 'slight', 'slim', 'slip', 'slope',
  'slot', 'slow', 'small', 'smart', 'smash', 'smell', 'smile', 'smoke', 'smooth', 'snack',
  'snail', 'snake', 'snap', 'snare', 'sneak', 'sneeze', 'sniff', 'snow', 'soak', 'soap',
  'soar', 'soccer', 'social', 'society', 'sock', 'socket', 'socks', 'soda', 'sofa', 'soft',
  'software', 'soil', 'solar', 'soldier', 'sole', 'solid', 'solo', 'solution', 'song', 'son',
  'soon', 'sore', 'sorry', 'soul', 'soup', 'sour', 'source', 'south', 'southern', 'space',
  'spade', 'span', 'spare', 'spark', 'sparrow', 'spatial', 'speaker', 'special', 'species',
  'specific', 'speech', 'speed', 'spell', 'spelling', 'sphere', 'spice', 'spicy', 'spider',
  'spike', 'spill', 'spin', 'spine', 'spiral', 'spirit', 'spite', 'splash', 'splendid',
  'sponge', 'sponsor', 'spoon', 'sport', 'sports', 'spot', 'spouse', 'spray', 'spread',
  'spring', 'sprint', 'sprout', 'spy', 'squad', 'square', 'squash', 'squeeze', 'squirrel',
  'stable', 'stack', 'stadium', 'staff', 'stage', 'stain', 'stair', 'stairs', 'stake',
  'stale', 'stalk', 'stall', 'stamp', 'stance', 'standard', 'staple', 'star', 'starch',
  'stare', 'stark', 'starter', 'startup', 'statement', 'static', 'station', 'statue',
  'status', 'steak', 'steal', 'steam', 'steel', 'steep', 'steer', 'stem', 'stereo', 'stern',
  'stew', 'sticker', 'stiff', 'sting', 'stir', 'stitch', 'stock', 'stomach', 'stone', 'stool',
  'storage', 'storm', 'story', 'stove', 'straight', 'strain', 'strand', 'strange', 'stranger',
  'strap', 'strategy', 'straw', 'strawberry', 'stray', 'streak', 'stream', 'street',
  'strength', 'stress', 'stretch', 'strict', 'stride', 'strike', 'string', 'strip', 'stripe',
  'strive', 'stroke', 'stroll', 'strong', 'structure', 'struggle', 'stub', 'stuck', 'student',
  'studio', 'stuff', 'stumble', 'stump', 'stun', 'stunt', 'stupid', 'sturdy', 'style',
  'subject', 'submarine', 'subtle', 'suburb', 'subway', 'succeed', 'success', 'sudden',
  'sue', 'suffer', 'sugar', 'suit', 'suitable', 'suitcase', 'suite', 'sum', 'summary',
  'summer', 'summit', 'sun', 'sunday', 'sunlight', 'sunny', 'sunrise', 'sunset', 'sunshine',
  'super', 'superb', 'superior', 'supper', 'supply', 'supreme', 'sure', 'surface', 'surf',
  'surge', 'surgeon', 'surgery', 'surname', 'surplus', 'surprise', 'surround', 'survey',
  'survival', 'survive', 'suspect', 'suspend', 'sustain', 'swallow', 'swamp', 'swan', 'swap',
  'swarm', 'sway', 'swear', 'sweat', 'sweater', 'sweep', 'sweet', 'swell', 'swift', 'swim',
  'swing', 'swiss', 'sword', 'symbol', 'symptom', 'syndrome', 'syntax', 'syrup', 'system',
  'tab', 'table', 'tablet', 'tackle', 'taco', 'tactic', 'tag', 'tail', 'tailor', 'talent',
  'tall', 'tame', 'tan', 'tank', 'tap', 'tape', 'target', 'tariff', 'tart', 'task', 'tasks',
  'taste', 'tasty', 'tattoo', 'tavern', 'tax', 'taxi', 'tea', 'teacher', 'team', 'tear',
  'tease', 'tech', 'technical', 'technique', 'teen', 'teeth', 'telecom', 'telephone',
  'telescope', 'television', 'temp', 'temper', 'temple', 'tempo', 'temporary', 'tempt', 'ten',
  'tenant', 'tend', 'tender', 'tennis', 'tense', 'tension', 'tent', 'tenth', 'term', 'terminal',
  'terms', 'terrace', 'terrain', 'terrible', 'territory', 'terror', 'textbook', 'textile',
  'texture', 'theater', 'theatre', 'theft', 'theme', 'theory', 'therapy', 'thermal', 'thesis',
  'thick', 'thief', 'thigh', 'thin', 'thing', 'things', 'thinker', 'third', 'thirst',
  'thirsty', 'thirteen', 'thirty', 'thorn', 'thorough', 'thought', 'thousand', 'thread',
  'threat', 'three', 'threshold', 'thrift', 'thrill', 'thrive', 'throat', 'throne', 'thumb',
  'thump', 'thunder', 'thursday', 'tick', 'ticket', 'tide', 'tidy', 'tier', 'tiger', 'tight',
  'tile', 'tilt', 'timber', 'time', 'timeline', 'timer', 'timid', 'tin', 'tingle', 'tint',
  'tiny', 'tip', 'tire', 'tired', 'tissue', 'title', 'toast', 'tobacco', 'today', 'toddler',
  'toe', 'tofu', 'toggle', 'toilet', 'token', 'tolerate', 'toll', 'tomato', 'tomb', 'tomorrow',
  'ton', 'tone', 'tongue', 'tonic', 'tonight', 'tool', 'toolkit', 'tooth', 'top', 'topic',
  'torch', 'tornado', 'torpedo', 'torque', 'tortoise', 'toss', 'total', 'tough', 'tour',
  'tourist', 'tournament', 'tow', 'towel', 'tower', 'town', 'toxic', 'toy', 'trace', 'tractor',
  'tradition', 'traffic', 'tragedy', 'tragic', 'trail', 'trailer', 'trainer', 'trait', 'tram',
  'trance', 'transcript', 'transfer', 'transform', 'transit', 'translate', 'transport', 'trap',
  'trash', 'trauma', 'tray', 'tread', 'treasure', 'treaty', 'tree', 'trek', 'tremble', 'trend',
  'trial', 'triangle', 'tribe', 'tribute', 'trick', 'trigger', 'trim', 'trio', 'trip',
  'triple', 'triumph', 'trivial', 'trolley', 'troop', 'trophy', 'tropical', 'trot', 'trouble',
  'trough', 'trousers', 'trout', 'truck', 'true', 'truly', 'trumpet', 'trunk', 'trust', 'truth',
  'tub', 'tube', 'tuck', 'tuesday', 'tuft', 'tug', 'tuition', 'tulip', 'tumble', 'tumor',
  'tuna', 'tune', 'tunic', 'tunnel', 'turban', 'turbine', 'turf', 'turkey', 'turmoil',
  'turnip', 'turtle', 'tutor', 'tuxedo', 'twelfth', 'twelve', 'twenty', 'twice', 'twig',
  'twilight', 'twin', 'twine', 'twinkle', 'twirl', 'twist', 'two', 'tycoon', 'typical',
  'tyrant', 'ugly', 'ultimate', 'umbrella', 'umpire', 'unable', 'unaware', 'uncle', 'unclear',
  'underneath', 'undergo', 'underline', 'unfair', 'unfold', 'unhappy', 'uniform', 'union',
  'unique', 'unit', 'unite', 'unity', 'universal', 'universe', 'university', 'unknown',
  'unlikely', 'unusual', 'upcoming', 'upper', 'upright', 'upset', 'upstairs', 'uptown',
  'upward', 'urban', 'urge', 'urgent', 'usage', 'useful', 'useless', 'user', 'usual',
  'usually', 'utility', 'utilize', 'utmost', 'utter', 'vacant', 'vacation', 'vaccine',
  'vacuum', 'vague', 'vain', 'valid', 'valley', 'valuable', 'value', 'valve', 'van', 'vanilla',
  'vanish', 'vanity', 'vapor', 'variable', 'variant', 'variety', 'various', 'varnish', 'vary',
  'vase', 'vast', 'vault', 'vector', 'vegan', 'vegetable', 'vehicle', 'veil', 'vein', 'velvet',
  'vendor', 'venom', 'vent', 'venture', 'venue', 'verb', 'verbal', 'verdict', 'verge', 'verse',
  'version', 'versus', 'vertical', 'vessel', 'vest', 'veteran', 'veto', 'via', 'viable',
  'vibe', 'vibrant', 'vibrate', 'vice', 'vicinity', 'victim', 'victor', 'victory', 'video',
  'viewer', 'vigil', 'vigor', 'viking', 'villa', 'village', 'villain', 'vine', 'vinegar',
  'vintage', 'viola', 'violate', 'violent', 'violet', 'violin', 'viper', 'viral', 'virgin',
  'virtual', 'virtue', 'virus', 'visa', 'visible', 'vision', 'visitor', 'visor', 'vista',
  'visual', 'vital', 'vitamin', 'vivid', 'vocal', 'vocation', 'vodka', 'vogue', 'voice',
  'void', 'volcano', 'volley', 'volt', 'voltage', 'volume', 'volunteer', 'vomit', 'vote',
  'voter', 'voucher', 'vow', 'vowel', 'voyage', 'vulgar', 'wade', 'wafer', 'waffle', 'wage',
  'wagon', 'waist', 'waiter', 'waitress', 'waive', 'wallet', 'walnut', 'walrus', 'wand',
  'wander', 'ward', 'wardrobe', 'ware', 'warehouse', 'warm', 'warmth', 'warning', 'warp',
  'warrant', 'warranty', 'warrior', 'wart', 'wary', 'washer', 'wasp', 'waste', 'water',
  'waterfall', 'watt', 'wave', 'waveform', 'wax', 'way', 'weak', 'wealth', 'wealthy', 'weapon',
  'weary', 'weather', 'weave', 'web', 'webcam', 'website', 'wedding', 'wedge', 'wednesday',
  'weed', 'week', 'weekday', 'weekend', 'weekly', 'weep', 'weigh', 'weight', 'weird', 'weld',
  'welfare', 'west', 'western', 'wet', 'whale', 'wharf', 'wheat', 'wheel', 'whiff', 'whim',
  'whine', 'whip', 'whirl', 'whisk', 'whisker', 'whiskey', 'whisper', 'whistle', 'white',
  'whole', 'wholesale', 'wick', 'wicked', 'wicker', 'wicket', 'wide', 'widow', 'width',
  'wield', 'wife', 'wig', 'wild', 'wildfire', 'wildlife', 'willow', 'wilt', 'wimp', 'wince',
  'winch', 'wind', 'windmill', 'window', 'windy', 'wine', 'wing', 'wink', 'winner', 'winter',
  'wipe', 'wire', 'wireless', 'wiring', 'wisdom', 'wise', 'wisp', 'wit', 'witch', 'withdraw',
  'wither', 'witness', 'witty', 'wizard', 'wobble', 'woe', 'wok', 'wolf', 'woman', 'womb',
  'women', 'wood', 'wooden', 'woodland', 'wool', 'word', 'wording', 'words', 'worker',
  'workflow', 'workout', 'workplace', 'workshop', 'workspace', 'world', 'worm', 'worn',
  'worse', 'worship', 'worst', 'worth', 'worthy', 'wound', 'woven', 'wow', 'wrangle', 'wrap',
  'wrapper', 'wrath', 'wreath', 'wreck', 'wren', 'wrench', 'wrestle', 'wretch', 'wriggle',
  'wring', 'wrinkle', 'wrist', 'writer', 'writing', 'written', 'wrong', 'wrote', 'yacht',
  'yak', 'yam', 'yank', 'yard', 'yarn', 'yawn', 'year', 'yearly', 'yearn', 'yeast', 'yell',
  'yellow', 'yelp', 'yes', 'yesterday', 'yield', 'yoga', 'yogurt', 'yoke', 'yolk', 'yonder',
  'young', 'youngster', 'youth', 'zebra', 'zen', 'zenith', 'zero', 'zest', 'zigzag', 'zinc',
  'zip', 'zipper', 'zodiac', 'zombie', 'zone', 'zoo', 'zoom', 'zucchini',
]);

const PROPER_NOUN_CUE_PREPOSITIONS = new Set([
  'call', 'called', 'calling', 'email', 'emailed', 'text', 'texted', 'message', 'messaged',
  'tell', 'told', 'ask', 'asked', 'meet', 'met', 'meeting', 'with', 'from', 'for', 'to',
  'project', 'about', 'ping', 'dm', 'sync', 'promised', 'remind', 'talk', 'talked', 'spoke',
  'chat', 'chatted', 'invite', 'invited', 'assign', 'assigned', 'cc', 'hi', 'hey', 'dear',
]);

export function normalizeLexiconTerm(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Checks whether a single word is a common everyday English word (including simple
 * regular plurals / verb inflections like "books", "called", "mailing").
 */
export function isCommonEnglishWord(rawWord: string): boolean {
  const w = normalizeLexiconTerm(rawWord).replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (!w) return true;
  if (w.length <= 2) return true;
  if (COMMON_ENGLISH_WORDS.has(w)) return true;

  if (w.endsWith('s') && w.length > 3 && COMMON_ENGLISH_WORDS.has(w.slice(0, -1))) {
    return true;
  }
  if (w.endsWith('es') && w.length > 4 && COMMON_ENGLISH_WORDS.has(w.slice(0, -2))) {
    return true;
  }
  if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2);
    if (COMMON_ENGLISH_WORDS.has(stem) || COMMON_ENGLISH_WORDS.has(`${stem}e`)) return true;
  }
  if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3);
    if (COMMON_ENGLISH_WORDS.has(stem) || COMMON_ENGLISH_WORDS.has(`${stem}e`)) return true;
  }
  if (w.endsWith('ly') && w.length > 4 && COMMON_ENGLISH_WORDS.has(w.slice(0, -2))) {
    return true;
  }
  return false;
}

/**
 * Phonetic key tailored for English, South Asian/Hinglish, and tech proper nouns.
 * Maps phonetically equivalent spellings onto the same code:
 * - "Mooky" / "Mookie" / "Muki" -> "muki"
 * - "Preeya" / "Priya" -> "pria"
 * - "Anania" / "Ananya" -> "anania"
 * - "Chaitania" / "Chaitanya" -> "caitania"
 */
export function computePhoneticKey(raw: string): string {
  let s = normalizeLexiconTerm(raw).replace(/[^a-z0-9]/g, '');
  if (!s) return '';

  // Digraphs & phonetic equivalences
  s = s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/zh/g, 'z')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/ch/g, 'c')
    .replace(/sh/g, 's')
    .replace(/c/g, 'k')
    // Aspirated stops common in Indian/Hinglish transliterations
    .replace(/([bdgktjmnr])h/g, '$1')
    // Vowel cluster normalization
    .replace(/(?:ee|ea|ie|ei|ii|ey)/g, 'i')
    .replace(/(?:oo|ou|uu)/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/y/g, 'i')
    // Collapse consecutive duplicate characters
    .replace(/(.)\1+/g, '$1');

  return s;
}

/**
 * Consonant skeleton preserving leading vowel (if any) so minor vowel shifts
 * ("Deepok" vs "Deepak", "Chetanya" vs "Chaitanya") collapse to the same key.
 */
export function computeConsonantSkeleton(raw: string): string {
  const key = computePhoneticKey(raw);
  if (key.length <= 2) return key;
  const first = key[0]!;
  const rest = key.slice(1).replace(/[aeiou]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[b.length]!;
}

export function normalizedSimilarity(a: string, b: string): number {
  const na = normalizeLexiconTerm(a).replace(/[^a-z0-9]/g, '');
  const nb = normalizeLexiconTerm(b).replace(/[^a-z0-9]/g, '');
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  const maxLen = Math.max(na.length, nb.length);
  return 1 - levenshteinDistance(na, nb) / maxLen;
}

interface CandidateVocabularyTerm {
  readonly text: string;
  readonly score: number;
}

function collectRankedVocabularyTerms(input: {
  readonly lexiconEntries: readonly LexiconEntry[];
  readonly people?: readonly PersonEntity[];
  readonly projects?: readonly ProjectEntity[];
  readonly places?: readonly SavedPlace[];
}): string[] {
  const byNorm = new Map<string, CandidateVocabularyTerm>();

  const register = (raw: string, score: number) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean.length < 2 || clean.length > 48) return;
    const norm = normalizeLexiconTerm(clean);
    if (!norm) return;
    const existing = byNorm.get(norm);
    if (!existing || score > existing.score) {
      byNorm.set(norm, { text: clean, score });
    }
  };

  for (const entry of input.lexiconEntries) {
    const sourceBonus = entry.source === 'manual' ? 50 : entry.source === 'learned-edit' ? 40 : 20;
    const aliasBonus = Math.min(20, entry.aliases.length * 6);
    const usageBonus = Math.min(30, entry.usageCount * 3);
    register(entry.canonical, sourceBonus + aliasBonus + usageBonus);
  }

  for (const p of input.people ?? []) {
    if (p.isDemoData) continue;
    register(p.name, 15 + Math.min(20, p.memoryIds.length * 2));
  }

  for (const proj of input.projects ?? []) {
    if (proj.isDemoData) continue;
    register(proj.name, 15 + Math.min(20, proj.memoryIds.length * 2));
  }

  for (const place of input.places ?? []) {
    if (place.kind === 'custom') {
      register(place.label, 12);
    }
  }

  return Array.from(byNorm.values())
    .sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))
    .map((v) => v.text);
}

/**
 * Builds Android 13+ EXTRA_BIASING_STRINGS / iOS contextualStrings from the user's
 * personal lexicon, people, projects, and custom places.
 */
export function buildContextualStrings(input: {
  readonly lexiconEntries: readonly LexiconEntry[];
  readonly people?: readonly PersonEntity[];
  readonly projects?: readonly ProjectEntity[];
  readonly places?: readonly SavedPlace[];
  readonly maxTerms?: number;
}): string[] {
  const maxTerms = input.maxTerms ?? 60;
  return collectRankedVocabularyTerms(input).slice(0, maxTerms);
}

/**
 * Builds a compact, natural initial prompt for whisper.cpp (`TranscribeOptions.prompt`).
 * Kept short (~450 chars max, well within Whisper's 224-token prompt window) and
 * returns `undefined` when empty so Whisper never receives noisy boilerplate.
 */
export function buildWhisperPrompt(input: {
  readonly lexiconEntries: readonly LexiconEntry[];
  readonly people?: readonly PersonEntity[];
  readonly projects?: readonly ProjectEntity[];
  readonly places?: readonly SavedPlace[];
  readonly maxChars?: number;
}): string | undefined {
  const maxChars = input.maxChars ?? 440;
  const ranked = collectRankedVocabularyTerms(input);
  if (ranked.length === 0) return undefined;

  const prefix = 'Names and terms: ';
  const selected: string[] = [];
  let currentLen = prefix.length + 1; // trailing period

  for (const term of ranked) {
    const addition = (selected.length > 0 ? 2 : 0) + term.length;
    if (currentLen + addition > maxChars) break;
    selected.push(term);
    currentLen += addition;
  }

  if (selected.length === 0) return undefined;
  return `${prefix}${selected.join(', ')}.`;
}

/**
 * Given N-best recognition alternatives from Android/iOS speech recognition (`ev.results`),
 * prefers a lower-ranked alternative when it contains more exact matches against the user's
 * known vocabulary terms without drastically changing the utterance length.
 */
export function selectBestSpeechAlternative(
  alternatives: readonly string[],
  vocabularyTerms: readonly string[]
): string {
  const cleaned = alternatives.map((a) => a.trim()).filter(Boolean);
  if (cleaned.length === 0) return '';
  if (cleaned.length === 1 || vocabularyTerms.length === 0) return cleaned[0]!;

  const normalizedTerms = Array.from(
    new Set(
      vocabularyTerms
        .map((t) => normalizeLexiconTerm(t))
        .filter((t) => t.length >= 3 && !isCommonEnglishWord(t))
    )
  );
  if (normalizedTerms.length === 0) return cleaned[0]!;

  const primary = cleaned[0]!;
  const primaryWords = primary.split(/\s+/).length;

  const scoreAlternative = (text: string, rankIndex: number): number => {
    const norm = normalizeLexiconTerm(text);
    let hits = 0;
    for (const term of normalizedTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(norm)) {
        hits += term.includes(' ') ? 2 : 1;
      }
    }
    // Slight preference for higher recognizer rank when lexicon hits tie
    return hits * 10 - rankIndex * 0.5;
  };

  let best = primary;
  let bestScore = scoreAlternative(primary, 0);

  for (let i = 1; i < cleaned.length; i += 1) {
    const alt = cleaned[i]!;
    const altWords = alt.split(/\s+/).length;
    // Reject wildly truncated/expanded hypotheses
    if (Math.abs(altWords - primaryWords) > Math.max(2, Math.ceil(primaryWords * 0.35))) {
      continue;
    }
    const score = scoreAlternative(alt, i);
    if (score > bestScore) {
      bestScore = score;
      best = alt;
    }
  }

  return best;
}

interface ParsedToken {
  readonly raw: string;
  readonly leading: string;
  readonly core: string;
  readonly possessive: string;
  readonly trailing: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly isSentenceStart: boolean;
}

function tokenizeWithSpans(text: string): ParsedToken[] {
  const tokens: ParsedToken[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let prevEndedSentence = true;

  while ((match = regex.exec(text)) !== null) {
    const raw = match[0]!;
    const startOffset = match.index;
    const endOffset = startOffset + raw.length;

    const leadMatch = raw.match(/^([^A-Za-z0-9]*)/);
    const leading = leadMatch ? leadMatch[1]! : '';
    const withoutLead = raw.slice(leading.length);
    const trailMatch = withoutLead.match(/([^A-Za-z0-9]*)$/);
    const trailing = trailMatch ? trailMatch[1]! : '';
    let core = withoutLead.slice(0, withoutLead.length - trailing.length);
    let possessive = '';

    const possMatch = core.match(/(?:'s|’s)$/);
    if (possMatch) {
      possessive = possMatch[0]!;
      core = core.slice(0, core.length - possessive.length);
    }

    tokens.push({
      raw,
      leading,
      core,
      possessive,
      trailing,
      startOffset,
      endOffset,
      isSentenceStart: prevEndedSentence,
    });

    prevEndedSentence = /[.!?]\s*$/.test(trailing) || /\n/.test(text.slice(endOffset, endOffset + 2));
  }

  return tokens;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasSpecialCasing(term: string): boolean {
  // e.g. "Muki", "Supabase", "ChatGPT", "iOS", "GitHub", "Deepak"
  return /[A-Z]/.test(term);
}

export interface LexiconCorrectionOutput {
  readonly text: string;
  readonly corrections: readonly NounCorrectionRecord[];
  readonly matchedEntryIds: readonly string[];
}

/**
 * Deterministic post-transcription proper-noun correction harness.
 *
 * Precision-first design:
 * 1. Learned exact multi-word & single-word aliases apply with `high` confidence
 *    (unless the alias is an everyday English word, in which case it is demoted to
 *    `medium` suggestion only in proper-noun context).
 * 2. Fuzzy phonetic + Levenshtein matching NEVER auto-corrects common English words
 *    or ambiguous multi-candidate collisions—ambiguous matches emit `suggested`
 *    records so the UI can show a calm 1-tap "Did you mean...?" prompt.
 */
export function applyLexiconCorrections(
  text: string,
  entries: readonly LexiconEntry[],
  options?: { readonly idPrefix?: string }
): LexiconCorrectionOutput {
  if (!text.trim() || entries.length === 0) {
    return { text, corrections: [], matchedEntryIds: [] };
  }

  const idPrefix = options?.idPrefix ?? 'ncor';
  let correctionCounter = 0;
  const nextCorrectionId = () => `${idPrefix}_${++correctionCounter}`;

  const corrections: NounCorrectionRecord[] = [];
  const matchedEntryIds = new Set<string>();
  const seenCorrectionKeys = new Set<string>();

  let workingText = text;

  // Build canonical lookup set so we never "correct" a word that is already a valid canonical term
  const canonicalByNorm = new Map<string, LexiconEntry>();
  for (const entry of entries) {
    canonicalByNorm.set(entry.normalizedCanonical, entry);
  }

  // Phase 1: Multi-word learned aliases (longest first, e.g. "super base" -> "Supabase")
  const multiWordAliases: { alias: string; normAlias: string; entry: LexiconEntry }[] = [];
  for (const entry of entries) {
    for (const alias of entry.aliases) {
      const cleanAlias = alias.trim();
      if (!cleanAlias.includes(' ')) continue;
      const normAlias = normalizeLexiconTerm(cleanAlias);
      if (normAlias === entry.normalizedCanonical) continue;
      multiWordAliases.push({ alias: cleanAlias, normAlias, entry });
    }
  }
  multiWordAliases.sort((a, b) => b.alias.length - a.alias.length);

  for (const { alias, entry } of multiWordAliases) {
    const pattern = new RegExp(
      `\\b${alias
        .trim()
        .split(/\s+/)
        .map(escapeRegExp)
        .join('\\s+')}\\b`,
      'gi'
    );
    let replacedOriginal: string | null = null;
    workingText = workingText.replace(pattern, (matched) => {
      if (!replacedOriginal) replacedOriginal = matched;
      return entry.canonical;
    });
    if (replacedOriginal) {
      matchedEntryIds.add(entry.id);
      const dedupeKey = `${normalizeLexiconTerm(replacedOriginal)}->${entry.normalizedCanonical}`;
      if (!seenCorrectionKeys.has(dedupeKey)) {
        seenCorrectionKeys.add(dedupeKey);
        corrections.push({
          id: nextCorrectionId(),
          original: replacedOriginal,
          corrected: entry.canonical,
          canonicalId: entry.id,
          confidence: 'high',
          status: 'auto_applied',
        });
      }
    }
  }

  // Phase 2: Single-word alias & fuzzy phonetic matching
  const singleWordEntries = entries.filter((e) => !e.canonical.includes(' '));
  const singleAliasMap = new Map<string, LexiconEntry[]>();
  for (const entry of entries) {
    for (const alias of entry.aliases) {
      const clean = alias.trim();
      if (!clean || clean.includes(' ')) continue;
      const norm = normalizeLexiconTerm(clean);
      if (norm === entry.normalizedCanonical) continue;
      const list = singleAliasMap.get(norm) ?? [];
      if (!list.some((e) => e.id === entry.id)) {
        list.push(entry);
        singleAliasMap.set(norm, list);
      }
    }
  }

  const tokens = tokenizeWithSpans(workingText);
  interface ReplacementOp {
    readonly start: number;
    readonly end: number;
    readonly replacement: string;
  }
  const replacements: ReplacementOp[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (!tok.core || tok.core.length < 3) continue;

    const normCore = normalizeLexiconTerm(tok.core);
    const prevCoreNorm = i > 0 ? normalizeLexiconTerm(tokens[i - 1]!.core) : '';
    const hasProperNounCue = PROPER_NOUN_CUE_PREPOSITIONS.has(prevCoreNorm);
    const isCapitalizedMidSentence = !tok.isSentenceStart && /^[A-Z]/.test(tok.core);
    const commonWord = isCommonEnglishWord(tok.core);

    // If token already matches a known canonical entry, handle casing polish or leave intact
    const exactCanonical = canonicalByNorm.get(normCore);
    if (exactCanonical) {
      matchedEntryIds.add(exactCanonical.id);
      if (
        tok.core !== exactCanonical.canonical &&
        hasSpecialCasing(exactCanonical.canonical) &&
        !commonWord &&
        tok.core === tok.core.toLowerCase()
      ) {
        replacements.push({
          start: tok.startOffset,
          end: tok.endOffset,
          replacement: `${tok.leading}${exactCanonical.canonical}${tok.possessive}${tok.trailing}`,
        });
        const dedupeKey = `${normCore}->${exactCanonical.normalizedCanonical}`;
        if (!seenCorrectionKeys.has(dedupeKey)) {
          seenCorrectionKeys.add(dedupeKey);
          corrections.push({
            id: nextCorrectionId(),
            original: tok.core,
            corrected: exactCanonical.canonical,
            canonicalId: exactCanonical.id,
            confidence: 'high',
            status: 'auto_applied',
          });
        }
      }
      continue;
    }

    // 2a. Check exact single-word learned alias
    const aliasMatches = singleAliasMap.get(normCore);
    if (aliasMatches && aliasMatches.length > 0) {
      const sorted = [...aliasMatches].sort((a, b) => b.usageCount - a.usageCount);
      const top = sorted[0]!;
      const dedupeKey = `${normCore}->${top.normalizedCanonical}`;

      if (sorted.length === 1 && (!commonWord || hasProperNounCue || isCapitalizedMidSentence)) {
        if (!commonWord) {
          replacements.push({
            start: tok.startOffset,
            end: tok.endOffset,
            replacement: `${tok.leading}${top.canonical}${tok.possessive}${tok.trailing}`,
          });
          matchedEntryIds.add(top.id);
          if (!seenCorrectionKeys.has(dedupeKey)) {
            seenCorrectionKeys.add(dedupeKey);
            corrections.push({
              id: nextCorrectionId(),
              original: tok.core,
              corrected: top.canonical,
              canonicalId: top.id,
              confidence: 'high',
              status: 'auto_applied',
            });
          }
        } else if (!seenCorrectionKeys.has(dedupeKey)) {
          // Common word that was previously learned as an alias -> suggest calmly rather than overwrite
          seenCorrectionKeys.add(dedupeKey);
          corrections.push({
            id: nextCorrectionId(),
            original: tok.core,
            corrected: top.canonical,
            canonicalId: top.id,
            confidence: 'medium',
            status: 'suggested',
            candidates: [top.canonical],
          });
        }
        continue;
      }

      if (sorted.length > 1 && !seenCorrectionKeys.has(dedupeKey)) {
        seenCorrectionKeys.add(dedupeKey);
        corrections.push({
          id: nextCorrectionId(),
          original: tok.core,
          corrected: top.canonical,
          canonicalId: top.id,
          confidence: 'medium',
          status: 'suggested',
          candidates: sorted.slice(0, 3).map((e) => e.canonical),
        });
        continue;
      }
    }

    // 2b. Fuzzy phonetic + Levenshtein matching (strictly guarded against common English words)
    if (tok.core.length < 4) continue;
    if (commonWord && !(isCapitalizedMidSentence && hasProperNounCue)) {
      continue;
    }

    const tokPhonetic = computePhoneticKey(tok.core);
    const tokSkeleton = computeConsonantSkeleton(tok.core);

    interface FuzzyHit {
      readonly entry: LexiconEntry;
      readonly dist: number;
      readonly exactPhonetic: boolean;
      readonly exactSkeleton: boolean;
      readonly score: number;
    }

    const hits: FuzzyHit[] = [];

    for (const entry of singleWordEntries) {
      if (entry.normalizedCanonical.length < 4) continue;
      if (Math.abs(entry.normalizedCanonical.length - normCore.length) > 2) continue;

      const dist = levenshteinDistance(normCore, entry.normalizedCanonical);
      const maxLen = Math.max(normCore.length, entry.normalizedCanonical.length);
      const exactPhonetic = tokPhonetic.length >= 3 && tokPhonetic === entry.phoneticKey;
      const entrySkeleton = computeConsonantSkeleton(entry.canonical);
      const exactSkeleton = tokSkeleton.length >= 3 && tokSkeleton === entrySkeleton;
      const sameInitialPhoneme =
        tokPhonetic.length > 0 &&
        entry.phoneticKey.length > 0 &&
        tokPhonetic[0] === entry.phoneticKey[0];

      // Qualification rules
      const qualifies =
        (exactPhonetic && dist <= 3 && dist / maxLen <= 0.6) ||
        (exactSkeleton && dist <= 2 && dist / maxLen <= 0.4) ||
        (dist === 1 && maxLen >= 5 && sameInitialPhoneme);

      if (!qualifies) continue;

      const score =
        (exactPhonetic ? 40 : 0) +
        (exactSkeleton ? 20 : 0) +
        (3 - Math.min(3, dist)) * 12 +
        Math.min(10, entry.usageCount);

      hits.push({ entry, dist, exactPhonetic, exactSkeleton, score });
    }

    if (hits.length === 0) continue;

    hits.sort((a, b) => b.score - a.score || a.dist - b.dist);
    const best = hits[0]!;
    // Never silently guess when a competing lexicon entry is also 1 edit away
    const uniqueClearWinner =
      hits.length === 1 || (hits[1]!.dist > 1 && best.score - hits[1]!.score >= 25);

    const dedupeKey = `${normCore}->${best.entry.normalizedCanonical}`;
    if (seenCorrectionKeys.has(dedupeKey)) continue;

    const canAutoApply =
      !commonWord &&
      uniqueClearWinner &&
      (best.exactPhonetic ||
        (best.dist === 1 && best.exactSkeleton) ||
        (best.dist === 1 && best.entry.normalizedCanonical.length >= 5 && (hasProperNounCue || isCapitalizedMidSentence)));

    if (canAutoApply) {
      replacements.push({
        start: tok.startOffset,
        end: tok.endOffset,
        replacement: `${tok.leading}${best.entry.canonical}${tok.possessive}${tok.trailing}`,
      });
      matchedEntryIds.add(best.entry.id);
      seenCorrectionKeys.add(dedupeKey);
      corrections.push({
        id: nextCorrectionId(),
        original: tok.core,
        corrected: best.entry.canonical,
        canonicalId: best.entry.id,
        confidence: 'high',
        status: 'auto_applied',
      });
    } else {
      seenCorrectionKeys.add(dedupeKey);
      corrections.push({
        id: nextCorrectionId(),
        original: tok.core,
        corrected: best.entry.canonical,
        canonicalId: best.entry.id,
        confidence: 'medium',
        status: 'suggested',
        candidates: hits.slice(0, 3).map((h) => h.entry.canonical),
      });
    }
  }

  // Apply replacements from right to left so string offsets stay valid
  if (replacements.length > 0) {
    let out = workingText;
    for (let i = replacements.length - 1; i >= 0; i -= 1) {
      const op = replacements[i]!;
      out = out.slice(0, op.start) + op.replacement + out.slice(op.end);
    }
    workingText = out;
  }

  return {
    text: workingText,
    corrections,
    matchedEntryIds: Array.from(matchedEntryIds),
  };
}

export interface LearnedEditCandidate {
  readonly alias: string;
  readonly canonical: string;
  readonly inferredKind: LexiconKind;
}

function stripOuterPunctuation(word: string): string {
  return word
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    .replace(/(?:'s|’s)$/i, '');
}

/**
 * Passive edit-diff learner:
 * Compares `beforeText` and `afterText` using token-level LCS alignment and extracts
 * probable proper-noun spelling corrections (e.g. "Deepok" -> "Deepak",
 * "super base" -> "Supabase", "muki" -> "Muki") while ignoring normal rewrites
 * ("Call Rahul" -> "Call Priya", "today" -> "tomorrow").
 */
export function extractLearnedCorrectionsFromEdit(
  beforeText: string,
  afterText: string
): LearnedEditCandidate[] {
  const rawBefore = beforeText.trim().split(/\s+/).map(stripOuterPunctuation).filter(Boolean);
  const rawAfter = afterText.trim().split(/\s+/).map(stripOuterPunctuation).filter(Boolean);

  if (rawBefore.length === 0 || rawAfter.length === 0) return [];
  // Bail out on very large transcripts to keep LCS fast in JS
  if (rawBefore.length > 350 || rawAfter.length > 350) return [];

  const n = rawBefore.length;
  const m = rawAfter.length;
  const normBefore = rawBefore.map((w) => w.toLowerCase());
  const normAfter = rawAfter.map((w) => w.toLowerCase());

  // Compute LCS table on lowercase words (exact case changes handled inside matched pairs below)
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (normBefore[i] === normAfter[j]) {
        dp[i]![j] = 1 + dp[i + 1]![j + 1]!;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
  }

  // Extract aligned anchors
  const anchors: { i: number; j: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (normBefore[i] === normAfter[j]) {
      anchors.push({ i, j });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  anchors.push({ i: n, j: m });

  interface Hunk {
    readonly beforeStart: number;
    readonly beforeWords: string[];
    readonly afterWords: string[];
  }

  const hunks: Hunk[] = [];
  let prevI = 0;
  let prevJ = 0;

  for (const anchor of anchors) {
    if (anchor.i > prevI && anchor.j > prevJ) {
      hunks.push({
        beforeStart: prevI,
        beforeWords: rawBefore.slice(prevI, anchor.i),
        afterWords: rawAfter.slice(prevJ, anchor.j),
      });
    }
    // Also detect explicit brand/noun capitalization edits on non-common single words (e.g. "muki" -> "Muki")
    if (anchor.i < n && anchor.j < m) {
      const bw = rawBefore[anchor.i]!;
      const aw = rawAfter[anchor.j]!;
      if (
        bw !== aw &&
        bw.toLowerCase() === aw.toLowerCase() &&
        /[A-Z]/.test(aw) &&
        !isCommonEnglishWord(aw) &&
        aw.length >= 3
      ) {
        hunks.push({
          beforeStart: anchor.i,
          beforeWords: [bw],
          afterWords: [aw],
        });
      }
    }
    prevI = anchor.i + 1;
    prevJ = anchor.j + 1;
  }

  // If user rewrote the entire note (> 5 hunks), do not infer spelling rules
  if (hunks.length === 0 || hunks.length > 5) return [];

  const results: LearnedEditCandidate[] = [];
  const seen = new Set<string>();

  for (const hunk of hunks) {
    if (hunk.beforeWords.length > 3 || hunk.afterWords.length > 3) continue;

    const alias = hunk.beforeWords.join(' ').trim();
    const canonical = hunk.afterWords.join(' ').trim();
    if (!alias || !canonical) continue;
    if (canonical.length < 3 || canonical.length > 48) continue;
    if (/^\d+$/.test(canonical) || /^\d+$/.test(alias)) continue;

    const normAlias = normalizeLexiconTerm(alias);
    const normCanonical = normalizeLexiconTerm(canonical);

    // Pure casing fix on a non-common word (e.g. "muki" -> "Muki", "supabase" -> "Supabase")
    if (normAlias === normCanonical) {
      if (!isCommonEnglishWord(canonical) && /[A-Z]/.test(canonical)) {
        const key = `${normAlias}->${canonical}`;
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            alias: '',
            canonical,
            inferredKind: inferLexiconKind(rawBefore, hunk.beforeStart, canonical),
          });
        }
      }
      continue;
    }

    // Reject everyday common-word-to-common-word edits ("today" -> "tomorrow", "milk" -> "bread")
    const aliasAllCommon = hunk.beforeWords.every((w) => isCommonEnglishWord(w));
    const canonicalAllCommon = hunk.afterWords.every((w) => isCommonEnglishWord(w));
    if (aliasAllCommon && canonicalAllCommon) continue;

    // Require phonetic or orthographic closeness so changing "Rahul" -> "Priya" is NOT learned as a typo
    const sim = normalizedSimilarity(alias, canonical);
    const samePhonetic =
      computePhoneticKey(alias).length >= 3 &&
      computePhoneticKey(alias) === computePhoneticKey(canonical);
    const sameSkeleton =
      computeConsonantSkeleton(alias).length >= 2 &&
      computeConsonantSkeleton(alias) === computeConsonantSkeleton(canonical);

    if (!samePhonetic && !sameSkeleton && sim < 0.45) {
      continue;
    }

    // Avoid learning a single everyday common word as an alias for another common word
    if (hunk.beforeWords.length === 1 && isCommonEnglishWord(alias) && canonicalAllCommon) {
      continue;
    }

    const key = `${normAlias}->${normCanonical}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      alias,
      canonical,
      inferredKind: inferLexiconKind(rawBefore, hunk.beforeStart, canonical),
    });
  }

  return results;
}

function inferLexiconKind(
  contextWords: readonly string[],
  index: number,
  _canonical: string
): LexiconKind {
  const prev = index > 0 ? contextWords[index - 1]!.toLowerCase() : '';
  if (prev === 'project' || prev === 'repo' || prev === 'app') return 'project';
  if (prev === 'at' || prev === 'in' || prev === 'near' || prev === 'reach') return 'place';
  if (
    [
      'call',
      'called',
      'email',
      'text',
      'tell',
      'ask',
      'meet',
      'met',
      'with',
      'from',
      'promised',
      'ping',
      'for',
      'to',
    ].includes(prev)
  ) {
    return 'person';
  }
  return 'term';
}

/**
 * Replaces whole-word/phrase occurrences of `fromPhrase` with `toPhrase` case-insensitively,
 * preserving possessive `'s` when present.
 */
export function replaceTermCaseInsensitive(
  text: string,
  fromPhrase: string,
  toPhrase: string
): { readonly text: string; readonly count: number } {
  const cleanFrom = fromPhrase.trim();
  const cleanTo = toPhrase.trim();
  if (!cleanFrom || !cleanTo || cleanFrom.toLowerCase() === cleanTo.toLowerCase()) {
    return { text, count: 0 };
  }
  const pattern = new RegExp(
    `\\b${cleanFrom
      .split(/\s+/)
      .map(escapeRegExp)
      .join('\\s+')}\\b`,
    'gi'
  );
  let count = 0;
  const next = text.replace(pattern, () => {
    count += 1;
    return cleanTo;
  });
  return { text: next, count };
}
