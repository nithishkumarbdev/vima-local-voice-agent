# Sample Conversation 2 - Unavailable Item, Alternative, and a Change of Mind

Captured from the CLI. Prices match `data/menu.json`.

```
You: add mutton biryani
Steward: Sorry, Mutton Biryani is unavailable. Would you like Butter Chicken or Chana Masala instead?

You: yes
Steward: Added Butter Chicken - ₹320 each.

You: also add fries
Steward: Added French Fries - ₹150 each.

You: actually cancel the fries and add a coke instead
Steward: Removed French Fries from your order. Added Coke - ₹60 each.

You: remove the butter chicken
Steward: Removed Butter Chicken from your order.

You: add a coke
Steward: Added Coke (2 total) - ₹60 each.

You: order summary
Steward: Here's your order:
- 2 x Coke = ₹120
Total: ₹120
```

Every item name, price, and availability state above is read directly from
`data/menu.json` - none of it is invented by the agent. The correction turn
("actually cancel the fries and add a coke instead") is handled as two
distinct actions (remove French Fries, add Coke) rather than one action
overwriting the other, since they touch different order slots.
