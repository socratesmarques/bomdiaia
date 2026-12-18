export class PersistenceUnavailable extends Error {
  constructor() {
    super('Banco de dados indisponível. Tente novamente quando a conexão for restabelecida.');
  }
}
