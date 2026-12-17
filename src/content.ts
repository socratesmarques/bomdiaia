import type { Settings } from './settings.js';

const catalog: Record<Settings['topics'][number], readonly string[]> = {
  cotidiano: [
    'Que pequeno ritual deixa suas manhãs mais tranquilas?',
    'Qual objeto você sempre leva quando sai de casa e por quê?',
    'Que tarefa de casa ficaria melhor com uma trilha sonora?',
    'Qual seria a melhor vista para ter da janela da sua cozinha?',
    'Que hábito novo você experimentaria por uma semana?',
    'Qual foi a surpresa mais agradável da sua semana?',
    'Que refeição simples merece virar tradição na sua casa?',
    'Que detalhe faz um café da manhã parecer especial?',
  ],
  memorias: [
    'Qual brincadeira da infância você teria vontade de jogar hoje?',
    'Que cheiro de comida te lembra uma época especial?',
    'Qual passeio de escola ficou na sua memória?',
    'Que invenção te surpreendeu quando você a viu pela primeira vez?',
    'Qual presente simples você guarda com carinho?',
    'Que frase engraçada de família merecia ser colocada num quadro?',
    'Qual história antiga você gosta de ouvir de novo?',
    'Que moda antiga você gostaria que voltasse?',
  ],
  natureza: [
    'Que árvore você plantaria na sua rua se pudesse escolher?',
    'Que ave você gostaria de observar de perto?',
    'Qual paisagem natural parece tirar seu dia do piloto automático?',
    'Qual fruta você cultivaria numa pequena horta?',
    'Que lugar você escolheria para ouvir o som da chuva?',
    'Qual animal seria um ótimo mascote para o seu bairro?',
    'Que céu inesquecível você já viu?',
    'Que trilha você gostaria de fazer com tempo para explorar?',
  ],
  cultura: [
    'Que livro você gostaria de poder ler pela primeira vez de novo?',
    'Qual música seria uma boa abertura para um filme sobre hoje?',
    'Que personagem de ficção você convidaria para um café?',
    'Qual prato típico você mais gosta de apresentar a alguém?',
    'Que tradição de outra cidade você gostaria de conhecer?',
    'Qual cena de um filme continua na sua cabeça?',
    'Que exposição você montaria se tivesse uma sala inteira de museu?',
    'Que instrumento musical você aprenderia só por diversão?',
  ],
  criatividade: [
    'Qual objeto comum você reinventaria para facilitar o seu dia?',
    'Que atividade entraria num feriado que você pudesse inventar?',
    'Qual nome você daria a um pequeno café de bairro?',
    'Qual seria o tema de um torneio divertido entre amigos?',
    'Quem seria o protagonista de uma história passada na sua rua?',
    'Que cor nova você inventaria e onde ela apareceria?',
    'Como seria o parque ideal se você pudesse desenhá-lo?',
    'O que você incluiria numa cápsula do tempo sobre este ano?',
  ],
  'bem-estar': [
    'Que lugar perto de você é bom para fazer uma pausa sem pressa?',
    'Qual atividade ajuda você a desacelerar no fim do dia?',
    'Que gesto simples costuma melhorar o humor de quem está por perto?',
    'Qual pequena conquista você gostaria de comemorar hoje?',
    'Que som você escolheria para acompanhar alguns minutos de descanso?',
    'Qual atividade ao ar livre te dá mais energia?',
    'Que gentileza alguém já fez e que você gostaria de repetir?',
    'Qual seria o melhor jeito de aproveitar uma hora livre hoje?',
  ],
};

const aliases = new Map([
  ['recordacao', 'lembranca'], ['memoria', 'lembranca'], ['recorda', 'lembra'],
  ['cancao', 'musica'], ['melodia', 'musica'],
  ['infancia', 'crianca'], ['garoto', 'crianca'],
  ['brincava', 'brincadeira'], ['jogo', 'brincadeira'], ['brincar', 'brincadeira'],
  ['odor', 'cheiro'], ['aroma', 'cheiro'], ['perfume', 'cheiro'],
  ['livraria', 'livro'], ['romance', 'livro'], ['filme', 'cinema'],
  ['caminhada', 'trilha'], ['caminhar', 'trilha'], ['horta', 'cultivo'], ['cultivar', 'cultivo'],
  ['descansar', 'pausa'], ['descanso', 'pausa'], ['relaxar', 'pausa'],
  ['comida', 'refeicao'], ['prato', 'refeicao'], ['desjejum', 'cafe'],
]);

const common = new Set('que qual quais quem como por para sem uma seu sua seus suas voce apenas fosse tem hoje gostaria gosta faria pode poderia quando mais pelo pela com dos das onde algo seria sobre muito'.split(' '));

export function fingerprint(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function concepts(text: string) {
  return new Set(fingerprint(text).split(' ')
    .filter(word => word.length >= 3 && !common.has(word))
    .map(word => word.length > 4 ? word.replace(/s$/, '') : word)
    .map(word => aliases.get(word) ?? word));
}

export function nearMeaning(a: string, b: string) {
  if (fingerprint(a) === fingerprint(b)) return true;
  const left = concepts(a);
  const right = concepts(b);
  const shared = [...left].filter(word => right.has(word)).length;
  const shorter = Math.min(left.size, right.size);
  return shared >= 2 && (shared / new Set([...left, ...right]).size >= 0.5 ||
    (shared >= 3 && shared / shorter >= 0.75));
}

export function suggestions(settings: Settings) {
  return settings.topics.flatMap(topic => catalog[topic].map((question, index) => ({
    topic, concept: topic + '-' + index, question,
  })));
}

export const greetings: Record<Settings['tone'], readonly string[]> = {
  acolhedor: ['Bom dia! Que a manhã comece com calma. ☀️', 'Bom dia! Espero que encontre um momento gostoso para você hoje.'],
  breve: ['Bom dia!', 'Bom dia, boa manhã!'],
  brincalhao: ['Bom dia! O despertador fez a parte dele. Agora é com o café. ☕', 'Bom dia! Que hoje renda mais histórias que bocejos.'],
};
