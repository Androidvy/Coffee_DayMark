import { ImgHTMLAttributes, useEffect, useState } from "react";

const LEGACY_LOCAL_ASSET_TO_WEBP: Record<string, string> = {
  "/assets/aistudio/Afterglow_coffee_bag_f248ce2f.png": "/assets/aistudio/Afterglow_coffee_bag_f248ce2f.webp",
  "/assets/aistudio/Canopy_coffee_bag_ff1ba68e.png": "/assets/aistudio/Canopy_coffee_bag_ff1ba68e.webp",
  "/assets/aistudio/Coffee_farm_photography_3379d7b6.png": "/assets/aistudio/Coffee_farm_photography_3379d7b6.webp",
  "/assets/aistudio/First_Light_coffee_bag_885c9feb.png": "/assets/aistudio/First_Light_coffee_bag_885c9feb.webp",
  "/assets/aistudio/Green_coffee_bean_photography_3900e8ad.png": "/assets/aistudio/Green_coffee_bean_photography_3900e8ad.webp",
  "/assets/aistudio/Morning_coffee_campaign_55f4ca95.png": "/assets/aistudio/Morning_coffee_campaign_55f4ca95.webp",
  "/assets/aistudio/Morning_ritual_photography_3a84bc89.png": "/assets/aistudio/Morning_ritual_photography_3a84bc89.webp",
  "/assets/aistudio/Night_Shift_coffee_bag_2124a486.png": "/assets/aistudio/Night_Shift_coffee_bag_2124a486.webp",
  "/assets/aistudio/Slow_morning_pour-over_e76b8985.png": "/assets/aistudio/Slow_morning_pour-over_e76b8985.webp",
  "/assets/aistudio/Small-batch_roaster_photography_1fb11278.png": "/assets/aistudio/Small-batch_roaster_photography_1fb11278.webp",
  "/src/assets/images/daybreak_coffee_bag_1797605641825.jpg": "/src/assets/images/daybreak_coffee_bag_1797605641825.webp",
  "/src/assets/images/highland_coffee_bag_1797605639045.jpg": "/src/assets/images/highland_coffee_bag_1797605639045.webp",
  "/src/assets/images/stillness_coffee_bag_1797605640198.jpg": "/src/assets/images/stillness_coffee_bag_1797605640198.webp",
  "/src/assets/images/sunbreak_coffee_bag_1797605640347.jpg": "/src/assets/images/sunbreak_coffee_bag_1797605640347.webp",
  "/src/assets/images/daymark_shipping_hero_1797301106847.jpg": "/src/assets/images/daymark_shipping_hero_1797301106847.webp",
};

export function resolveOptimizedAssetUrl(url: string): string {
  return LEGACY_LOCAL_ASSET_TO_WEBP[url] ?? url;
}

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
  const normalizedSrc = resolveOptimizedAssetUrl(src);
  const [currentSrc, setCurrentSrc] = useState(normalizedSrc);

  useEffect(() => {
    setCurrentSrc(normalizedSrc);
  }, [normalizedSrc]);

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
