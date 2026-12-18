import { ImgHTMLAttributes, useEffect, useState } from "react";

interface ResilientImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src: string;
  fallbackSrc: string;
}

export function ResilientImage({
  src,
  fallbackSrc,
  onError,
  decoding = "async",
  ...rest
}: ResilientImageProps) {
  const [currentSrc, setCurrentSrc] = useState(src);

  useEffect(() => {
    setCurrentSrc(src);
  }, [src]);

  return (
    <img
      {...rest}
      decoding={decoding}
      src={currentSrc}
      onError={(e) => {
        if (currentSrc !== fallbackSrc) {
          setCurrentSrc(fallbackSrc);
        }
        onError?.(e);
      }}
    />
  );
}
