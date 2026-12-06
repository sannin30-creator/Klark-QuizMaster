export enum ImageFit {
  Contain = "Contain",
  Cover = "Cover",
  Width = "Width",
  Height = "Height"
}

export const imageFitText: Record<ImageFit, string> = {
  [ImageFit.Contain]: "Показать изображение целиком",
  [ImageFit.Cover]: "Заполнить доступное пространство",
  [ImageFit.Width]: "Заполнить по ширине",
  [ImageFit.Height]: "Заполнить по высоте"
};

// UUID to an image on the server
export type ImageRef = string;
