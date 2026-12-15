"""Starter secret words, waiting marquees, and suggest-axis labels for
`manage.py seed_onesenough_content`.

Words are deduplicated case-insensitively on seed (first spelling wins).
"""

SECRET_WORDS: list[str] = [
    "shamrock", "jig", "shanty", "plank", "Accordion", "Atlantis", "Avalanche", "Avocado",
    "Baguette", "Bamboo", "Banjo", "Blacksmith", "Blender", "Bonsai", "Boomerang", "Broccoli",
    "Labyrinth", "Candelabra", "Chameleon", "Compass", "Constellation", "Corkscrew", "Cowboy",
    "Origami", "Dandelion", "Domino", "Dragon", "Eclipse", "Espresso", "Flamingo", "Gondola",
    "Hammock", "Hedgehog", "Hologram", "Hourglass", "Igloo", "Jellyfish", "Kaleidoscope",
    "Kangaroo", "Lantern", "Leprechaun", "Llama", "Marshmallow", "Metropolis", "Microscope",
    "Minotaur", "Monsoon", "Odyssey", "Pendulum", "Pineapple", "Quicksand", "Scarecrow",
    "Sphinx", "Trampoline", "Almanac", "Anvil", "Archipelago", "Armadillo", "Artichoke",
    "Astrolabe", "Astronaut", "Banshee", "Behemoth", "Blueprint", "Bourbon", "Catapult",
    "Centaur", "Chandelier", "Chimera", "Cinnamon", "Cobblestone", "Colosseum", "Coyote",
    "Cranberry", "Crucible", "Cyclops", "Daffodil", "Falcon", "Gargoyle", "Gazebo", "Goblin",
    "Griffin", "Harmonica", "Harpoon", "Hieroglyph", "Hurricane", "Kraken", "Lavender",
    "Mammoth", "Monocle", "Narwhal", "Nectarine", "Pegasus", "Platypus", "Porcupine", "Quiver",
    "Redwood", "Silhouette", "Stethoscope", "Sundial", "Telescope", "Thunderstorm", "Walrus",
    "Zephyr",
]

# Each marquee is the suggestion only; the UI prepends "While you’re waiting for your clues, you could…".
MARQUEES: list[str] = [
    "refill the dog water",
    "give someone a foot rub",
    "refill everyone’s drinks",
    "do jumping jacks",
    "touch your toes",
    "text your parents",
    "pet the dog",
    "close an unnecessary browser tab",
    "hydrate",
    "tidy up",
    "water the plants",
    "do push ups",
    "walk around",
    "floss your teeth",
    "take out the trash",
    "do sit-ups",
    "bust out some snacks",
    "change the tunes",
    "stretch your legs",
]

# (axis, label). Axis A and B are paired in the "suggest a secret word" prompt.
SUGGEST_AXES: list[tuple[str, str]] = [
    *[("a", label) for label in (
        "historical", "nerdy", "sporty", "sexy", "businessy", "spooky", "futuristic",
    )],
    *[("b", label) for label in (
        "places", "persons", "things", "ideas", "people", "locations", "objects",
    )],
]
