// Server error types
export const enum ServerError {
  MalformedMessage = "MalformedMessage",
  InvalidToken = "InvalidToken",
  InvalidNameLength = "InvalidNameLength",
  UsernameTaken = "UsernameTaken",
  InappropriateName = "InappropriateName",
  NotJoinable = "NotJoinable",
  CapacityReached = "CapacityReached",
  UnknownPlayer = "UnknownPlayer",
  Unexpected = "Unexpected",
  InvalidPermission = "InvalidPermission",
  UnexpectedMessage = "UnexpectedMessage",
  InvalidAnswer = "InvalidAnswer"
}

// Messages for different server errors
export const errorText: Record<ServerError, string> = {
  [ServerError.MalformedMessage]: "Клиент отправил недопустимое сообщение",
  [ServerError.InvalidToken]:
    "Неверный код игры. Проверьте правильность ввода",
  [ServerError.InvalidNameLength]: "Недопустимая длина имени",
  [ServerError.UsernameTaken]: "Это имя уже используется",
  [ServerError.InappropriateName]:
    "Это имя недопустимо. Выберите другое",
  [ServerError.NotJoinable]: "К викторине нельзя присоединиться",
  [ServerError.CapacityReached]: "Викторина заполнена",
  [ServerError.UnknownPlayer]: "Участник не найден",
  [ServerError.Unexpected]: "Произошла непредвиденная ошибка",
  [ServerError.InvalidPermission]: "У вас нет прав для этого действия",
  [ServerError.UnexpectedMessage]: "Клиент и сервер рассинхронизированы",
  [ServerError.InvalidAnswer]: "Недопустимый тип ответа"
};
