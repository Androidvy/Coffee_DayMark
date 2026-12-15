import { useEffect, useState } from "react";
import { FREE_SHIPPING_LABEL, PRODUCT_MAP } from "./data/products";
import { CartProvider, useCart } from "./context/CartContext";
import { Header } from "./components/Header";
import { Footer } from "./components/Footer";
import { CartDrawer } from "./components/CartDrawer";
import { SplashScreen } from "./components/SplashScreen";
import { HomePage } from "./pages/HomePage";
import { ShopPage } from "./pages/ShopPage";
import { ProductPage } from "./pages/ProductPage";
import { ApproachPage } from "./pages/ApproachPage";
import { CartPage } from "./pages/CartPage";
import { CheckoutPage } from "./pages/CheckoutPage";
import { OrderConfirmationPage } from "./pages/OrderConfirmationPage";
import { ShippingPage } from "./pages/ShippingPage";

function DaymarkShell() {
  const { route, search, navigate } = useCart();
  const [showSplash, setShowSplash] = useState(() => route === "/");

  useEffect(() => {
    switch (route) {
      case "/shop":
        document.title = "Shop All Coffee | DAYMARK";
        break;
      case "/product": {
        const id = new URLSearchParams(search).get("id") || "";
        const product = PRODUCT_MAP.get(id);
        document.title = product ? `${product.name} | DAYMARK` : "Product not found | DAYMARK";
        break;
      }
      case "/approach":
        document.title = "Our Approach | DAYMARK";
        break;
      case "/cart":
        document.title = "Shopping Bag | DAYMARK";
        break;
      case "/checkout":
        document.title = "Checkout | DAYMARK";
        break;
      case "/order-confirmation":
        document.title = "Order Confirmation | DAYMARK";
        break;
      case "/pages/shipping":
        document.title = `Free Shipping ${FREE_SHIPPING_LABEL} | DAYMARK`;
        break;
      default:
        document.title = "DAYMARK | Specialty Coffee for Better Mornings";
        break;
    }
  }, [route, search]);

  const handleSplashComplete = () => {
    setShowSplash(false);
    if (route !== "/") {
      navigate("/");
    }
  };

  return (
    <>
      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}
      <Header />
      {route === "/" && <HomePage />}
      {route === "/shop" && <ShopPage />}
      {route === "/product" && <ProductPage />}
      {route === "/approach" && <ApproachPage />}
      {route === "/cart" && <CartPage />}
      {route === "/checkout" && <CheckoutPage />}
      {route === "/order-confirmation" && <OrderConfirmationPage />}
      {route === "/pages/shipping" && <ShippingPage />}
      <Footer />
      <CartDrawer />
    </>
  );
}

export default function App() {
  return (
    <CartProvider>
      <DaymarkShell />
    </CartProvider>
  );
}
