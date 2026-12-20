export type RoastType = "light" | "medium" | "decaf";

export interface ProductDimensionsCm {
  length: number;
  width: number;
  height: number;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  origin?: string;
  notes: string;
  price: number;
  roast: RoastType;
  bg: string;
  image: string;
  additionalImages?: string[];
  fallbackImage: string;
  description: string;
  brewTip: string;
  weight: string;
  weightGrams: number;
  grossWeightGrams: number;
  dimensionsCm: ProductDimensionsCm;
}

export interface CustomerReview {
  id: string;
  userId?: string;
  author: string;
  city: string;
  productId: string;
  productName: string;
  rating: number;
  title: string;
  quote: string;
  brewMethod: string;
  createdAt?: string;
}

export const FREE_SHIPPING_THRESHOLD = 1500;
export const FREE_SHIPPING_LABEL = "₹1,500+";

export const PRODUCTS: Product[] = [
  {
    id: "first-light",
    name: "First Light",
    category: "House Blend",
    origin: "House Blend",
    notes: "Milk chocolate · orange zest",
    price: 220,
    roast: "medium",
    bg: "#F9CB55",
    image: "/assets/aistudio/First_Light_coffee_bag_885c9feb.webp",
    additionalImages: [],
    fallbackImage: "/images/first-light.svg",
    description:
      "Balanced and comforting for everyday mornings. Roasted medium for natural sweetness with creamy milk chocolate body and a bright orange zest finish.",
    brewTip: "18 g coffee to 290 ml water at 93°C. Works well for pour-over, moka pot, and daily drip.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "afterglow",
    name: "Afterglow",
    category: "Single Origin",
    origin: "Colombia",
    notes: "Cherry · brown sugar",
    price: 657,
    roast: "light",
    bg: "#EE9D94",
    image: "/assets/aistudio/Afterglow_coffee_bag_f248ce2f.webp",
    additionalImages: [],
    fallbackImage: "/images/afterglow.svg",
    description:
      "A single-origin Colombian roast kept light to highlight ripe stone-fruit sweetness, crisp cherry brightness, and lingering caramelized brown sugar.",
    brewTip: "16 g coffee to 260 ml water at 94°C with a slow, steady center pour for clean sweetness.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "canopy",
    name: "Canopy",
    category: "Single Origin",
    origin: "Ethiopia",
    notes: "Peach · bergamot",
    price: 852,
    roast: "medium",
    bg: "#B9CCAB",
    image: "/assets/aistudio/Canopy_coffee_bag_ff1ba68e.webp",
    additionalImages: [],
    fallbackImage: "/images/canopy.svg",
    description:
      "Expressive Ethiopian coffee with delicate tea-like aromatics. Expect juicy ripe peach, lifted bergamot citrus, and a silky clean finish.",
    brewTip: "15 g coffee to 250 ml water at 94°C in a conical pour-over dripper for floral clarity.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "night-shift",
    name: "Night Shift",
    category: "Decaf Blend",
    origin: "Decaf Blend",
    notes: "Cocoa · toasted almond",
    price: 658,
    roast: "decaf",
    bg: "#C9BDE6",
    image: "/assets/aistudio/Night_Shift_coffee_bag_2124a486.webp",
    additionalImages: [],
    fallbackImage: "/images/night-shift.svg",
    description:
      "Full coffee flavor without the caffeine. Rich dark cocoa and warm toasted almond notes crafted for evening cups or late-night focus.",
    brewTip: "18 g coffee to 280 ml water at 92°C. Smooth black or paired with warm steamed milk.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "sunbreak",
    name: "Sunbreak",
    category: "Single Origin",
    origin: "Ethiopia",
    notes: "Jasmine · blood orange · honey",
    price: 890,
    roast: "light",
    bg: "#F3B995",
    image: "/src/assets/images/sunbreak_coffee_bag_1797605640347.webp",
    additionalImages: [],
    fallbackImage: "/images/canopy.svg",
    description:
      "High-grown washed Ethiopian beans roasted light for vibrant floral aromatics, candied blood orange acidity, and a clover honey finish.",
    brewTip: "15 g coffee to 250 ml water at 95°C using a V60 or Kalita Wave.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "highland",
    name: "Highland",
    category: "Single Origin",
    origin: "Colombia",
    notes: "Caramel · red apple · hazelnut",
    price: 685,
    roast: "medium",
    bg: "#AFC6D8",
    image: "/src/assets/images/highland_coffee_bag_1797605639045.webp",
    additionalImages: [],
    fallbackImage: "/images/afterglow.svg",
    description:
      "Silky Huila micro-lot roasted medium for rich caramel sweetness, crisp red apple juiciness, and a clean roasted hazelnut finish.",
    brewTip: "18 g coffee to 300 ml water at 93°C. Versatile across espresso, AeroPress, and French press.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "daybreak",
    name: "Daybreak",
    category: "House Blend",
    origin: "House Blend",
    notes: "Apricot · toasted oat · cane sugar",
    price: 540,
    roast: "light",
    bg: "#E9D8B4",
    image: "/src/assets/images/daybreak_coffee_bag_1797605641825.webp",
    additionalImages: [],
    fallbackImage: "/images/first-light.svg",
    description:
      "A bright morning house blend combining washed Latin American lots for delicate apricot sweetness, toasted oat warmth, and crisp clarity.",
    brewTip: "16 g coffee to 265 ml water at 94°C. Ideal for slow morning pour-overs and iced filter.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
  {
    id: "stillness",
    name: "Stillness",
    category: "Decaf Blend",
    origin: "Decaf Blend",
    notes: "Dark plum · cacao · Madagascar vanilla",
    price: 695,
    roast: "decaf",
    bg: "#D8B4B8",
    image: "/src/assets/images/stillness_coffee_bag_1797605640198.webp",
    additionalImages: [],
    fallbackImage: "/images/night-shift.svg",
    description:
      "Sugarcane-ethyl-acetate decaffeinated Colombian blend delivering velvety dark plum fruit, roasted cacao depth, and a calm vanilla finish.",
    brewTip: "19 g coffee to 285 ml water at 92°C for syrupy body in French press or espresso.",
    weight: "12 oz (340 g)",
    weightGrams: 340,
    grossWeightGrams: 365,
    dimensionsCm: { length: 22, width: 13, height: 9 },
  },
];

export const PRODUCT_MAP = new Map<string, Product>(PRODUCTS.map((p) => [p.id, p]));

export const ROAST_LABELS: Record<RoastType, string> = {
  light: "Light roast",
  medium: "Medium roast",
  decaf: "Decaf",
};

export const INDIAN_STATES: string[] = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

export function formatPrice(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₹${Math.round(safe).toLocaleString("en-IN")}`;
}

export function formatWeightGrams(grams: number): string {
  const safe = Math.max(0, Math.round(Number(grams) || 0));
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(safe % 1000 === 0 ? 0 : 2)} kg`;
  }
  return `${safe} g`;
}

export function isFreeShipping(subtotal: number, threshold = FREE_SHIPPING_THRESHOLD): boolean {
  return subtotal >= threshold;
}
