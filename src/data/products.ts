export type RoastType = "light" | "medium" | "decaf";

export interface Product {
  id: string;
  name: string;
  category: string;
  notes: string;
  price: number;
  roast: RoastType;
  bg: string;
  image: string;
  fallbackImage: string;
  description: string;
  brewTip: string;
  weight: string;
}

export interface CustomerReview {
  id: string;
  author: string;
  city: string;
  productId: string;
  productName: string;
  rating: number;
  title: string;
  quote: string;
  brewMethod: string;
}

export const FREE_SHIPPING_THRESHOLD = 1500;
export const FREE_SHIPPING_LABEL = "₹1,500+";

export const PRODUCTS: Product[] = [
  {
    id: "first-light",
    name: "First Light",
    category: "House Blend",
    notes: "Milk chocolate · orange zest",
    price: 220,
    roast: "medium",
    bg: "#F9CB55",
    image: "/assets/aistudio/First_Light_coffee_bag_885c9feb.png",
    fallbackImage: "/images/first-light.svg",
    description:
      "Balanced and comforting for everyday mornings. Roasted medium for natural sweetness with creamy milk chocolate body and a bright orange zest finish.",
    brewTip: "18 g coffee to 290 ml water at 93°C. Works well for pour-over, moka pot, and daily drip.",
    weight: "12 oz (340 g)",
  },
  {
    id: "afterglow",
    name: "Afterglow",
    category: "Colombia",
    notes: "Cherry · brown sugar",
    price: 657,
    roast: "light",
    bg: "#EE9D94",
    image: "/assets/aistudio/Afterglow_coffee_bag_f248ce2f.png",
    fallbackImage: "/images/afterglow.svg",
    description:
      "A single-origin Colombian roast kept light to highlight ripe stone-fruit sweetness, crisp cherry brightness, and lingering caramelized brown sugar.",
    brewTip: "16 g coffee to 260 ml water at 94°C with a slow, steady center pour for clean sweetness.",
    weight: "12 oz (340 g)",
  },
  {
    id: "canopy",
    name: "Canopy",
    category: "Ethiopia",
    notes: "Peach · bergamot",
    price: 852,
    roast: "medium",
    bg: "#B9CCAB",
    image: "/assets/aistudio/Canopy_coffee_bag_ff1ba68e.png",
    fallbackImage: "/images/canopy.svg",
    description:
      "Expressive Ethiopian coffee with delicate tea-like aromatics. Expect juicy ripe peach, lifted bergamot citrus, and a silky clean finish.",
    brewTip: "15 g coffee to 250 ml water at 94°C in a conical pour-over dripper for floral clarity.",
    weight: "12 oz (340 g)",
  },
  {
    id: "night-shift",
    name: "Night Shift",
    category: "Decaf Blend",
    notes: "Cocoa · toasted almond",
    price: 658,
    roast: "decaf",
    bg: "#C9BDE6",
    image: "/assets/aistudio/Night_Shift_coffee_bag_2124a486.png",
    fallbackImage: "/images/night-shift.svg",
    description:
      "Full coffee flavor without the caffeine. Rich dark cocoa and warm toasted almond notes crafted for evening cups or late-night focus.",
    brewTip: "18 g coffee to 280 ml water at 92°C. Smooth black or paired with warm steamed milk.",
    weight: "12 oz (340 g)",
  },
];

export const CUSTOMER_REVIEWS: CustomerReview[] = [
  {
    id: "rev-1",
    author: "Ananya Deshmukh",
    city: "Bengaluru",
    productId: "first-light",
    productName: "First Light",
    rating: 5,
    title: "My reliable 7 a.m. pour-over",
    quote:
      "Sweet milk chocolate up front with just enough orange brightness to wake the palate. The bag arrived freshly roasted and dialed in on the very first brew.",
    brewMethod: "V60 Pour-over",
  },
  {
    id: "rev-2",
    author: "Rohan Kulkarni",
    city: "Mumbai",
    productId: "canopy",
    productName: "Canopy",
    rating: 5,
    title: "Peach and bergamot clarity in every cup",
    quote:
      "Clean aromatics from the moment you open the bag. Canopy brews cleanly without bitterness and stays sweet even as the cup cools down.",
    brewMethod: "Chemex",
  },
  {
    id: "rev-3",
    author: "Meera Nair",
    city: "Kochi",
    productId: "afterglow",
    productName: "Afterglow",
    rating: 5,
    title: "Bright cherry finish, zero guesswork",
    quote:
      "Everything you need to brew it well is printed clearly on the bag. Afterglow has become our weekend ritual—vivid cherry notes balanced with brown sugar.",
    brewMethod: "AeroPress",
  },
  {
    id: "rev-4",
    author: "Vikramaditya Rao",
    city: "Hyderabad",
    productId: "night-shift",
    productName: "Night Shift",
    rating: 5,
    title: "Finally a decaf that tastes rich and whole",
    quote:
      "Usually decaf tastes flat, but Night Shift genuinely delivers toasted almond and cocoa warmth. Great for an after-dinner cup without keeping me awake.",
    brewMethod: "French Press",
  },
  {
    id: "rev-5",
    author: "Priya Krishnan",
    city: "Chennai",
    productId: "first-light",
    productName: "First Light",
    rating: 5,
    title: "Freshness you can smell as soon as you grind",
    quote:
      "Roasting Monday to Thursday really makes a difference. Consistent bloom every morning, and combining three bags unlocked free shipping easily.",
    brewMethod: "South Indian Filter",
  },
  {
    id: "rev-6",
    author: "Kabir Malhotra",
    city: "New Delhi",
    productId: "canopy",
    productName: "Canopy",
    rating: 5,
    title: "Clean, floral, and effortless",
    quote:
      "Ordered Canopy alongside First Light—both bags arrived neatly packed and visibly fresh. The peach note shines through cleanly on iced pour-over.",
    brewMethod: "Iced Pour-over",
  },
];

export const PRODUCT_MAP = new Map<string, Product>(PRODUCTS.map((p) => [p.id, p]));

export const ROAST_LABELS: Record<RoastType, string> = {
  light: "Light roast",
  medium: "Medium roast",
  decaf: "Decaf",
};

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

export function formatPrice(amount: number): string {
  return inrFormatter.format(amount);
}

export function isFreeShipping(amount: number): boolean {
  return amount >= FREE_SHIPPING_THRESHOLD;
}

export const INDIAN_STATES: string[] = [
  "Andaman and Nicobar Islands",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chandigarh",
  "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu",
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
  "Lakshadweep",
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
