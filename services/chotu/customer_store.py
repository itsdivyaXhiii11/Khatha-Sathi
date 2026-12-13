
import json
import re
import uuid
from pathlib import Path

from paths import MOCK_CUSTOMERS

CUSTOMER_FILE = Path(MOCK_CUSTOMERS)


class CustomerStore:
    def __init__(self):
        if not CUSTOMER_FILE.exists():
            CUSTOMER_FILE.write_text("[]", encoding="utf-8")

    def load(self):
        with CUSTOMER_FILE.open("r", encoding="utf-8") as file:
            return json.load(file)

    def save(self, customers):
        temporary = CUSTOMER_FILE.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(customers, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temporary.replace(CUSTOMER_FILE)

    def normalize(self, value):
        return " ".join(str(value or "").casefold().split())

    def search(self, name, shop_id="DEMO_SHOP"):
        query = self.normalize(name)
        if not query:
            return []

        customers = self.load()
        matches = []

        for customer in customers:
            if customer.get("shop_id") != shop_id:
                continue

            names = [
                customer.get("name", ""),
                *(customer.get("aliases") or []),
            ]

            for candidate in names:
                candidate = self.normalize(candidate)

                if (
                    query == candidate
                    or re.search(
                        r"(?<!\w)" + re.escape(query) + r"(?!\w)",
                        candidate,
                    )
                ):
                    matches.append(customer)
                    break

        return matches

    def create_customer(
        self,
        name,
        aliases=None,
        locality=None,
        phone=None,
        shop_id="DEMO_SHOP",
    ):
        if not str(name).strip():
            raise ValueError("Customer name is required")

        customers = self.load()

        customer = {
            "id": str(uuid.uuid4()),
            "shop_id": shop_id,
            "name": str(name).strip(),
            "aliases": aliases or [],
            "locality": locality,
            "phone": phone,
        }

        customers.append(customer)
        self.save(customers)

        return customer


if __name__ == "__main__":
    store = CustomerStore()

    print("Searching Ramesh:")
    for customer in store.search("Ramesh"):
        print(customer["name"], customer["aliases"])

    print("\nSearching a new name:")
    print(store.search("Ayesha"))
