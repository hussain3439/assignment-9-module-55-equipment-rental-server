import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";
import Stripe from "stripe";

const PORT = process.env.PORT || 5000;
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const app = express();

app.use(cors());
app.use(express.json());

const client =
  new MongoClient(`mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-khznulz-shard-00-00.prdzdmt.mongodb.net:27017,ac-khznulz-shard-00-01.prdzdmt.mongodb.net:27017,ac-khznulz-shard-00-02.prdzdmt.mongodb.net:27017/?ssl=true&replicaSet=atlas-12cy19-shard-0&authSource=admin
`);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}
const connectClient = await connectToMongoDB();
const database = connectClient.db("equipmentDB");

const usersCollection = database.collection("user");
const equipmentsCollection = database.collection("equipments");
const bookingsCollection = database.collection("bookings");
const favoritesCollection = database.collection("favorites");

app.get("/", async (req, res) => {
  res.send({ msg: "The equipment is fine!" });
});

// users related apis:
app.get("/users", async (req, res) => {
  const result = await usersCollection.find({}).toArray();
  res.send(result);
  // console.log(result, "The all users is...");
});

// equipments related apis:
app.post("/equipments", async (req, res) => {
  const data = {
    ...req.body,
    dateEquipment: new Date().toISOString(),
  };
  const result = await equipmentsCollection.insertOne(data);
  res.send(result);
  //   console.log(result, "the post equipment is...");
});
app.get("/equipments/owner/:email", async (req, res) => {
  const email = req.params.email;
  const query = { ownerEmail: email };
  const result = await equipmentsCollection
    .find(query)
    .sort({ dateEquipment: -1 })
    .toArray();
  res.send(result);
  // console.log(result, 'specefiq owner all equepments')
});
app.get("/equipments", async (req, res) => {
  const query = {};

  if (req.query) {
    if (req.query.name) {
      query.name = req.query.name;
    }
    if (req.query.rentalType) {
      query.rentalType = req.query.rentalType;
    }
    if (req.query.category && req.query.category !== "All Categories") {
      query.category = req.query.category;
    }
    if (req.query.minPrice || req.query.maxPrice) {
      query.price = {};

      if (req.query.minPrice) {
        query.price.$gte = Number(req.query.minPrice);
      }

      if (req.query.maxPrice) {
        query.price.$lte = Number(req.query.maxPrice);
      }
    }
    if (req.query.availability === "available") {
      query.quantity = { $gt: 0 };
    }

    if (req.query.availability === "unavailable") {
      query.quantity = { $lte: 0 };
    }
    if (req.query.search) {
      query.$or = [
        { name: { $regex: req.query.search, $options: "i" } },
        { location: { $regex: req.query.search, $options: "i" } },
      ];
    }
  }
  let sortOption = { dateEquipment: -1 };

  if (req.query.sort === "price-asc") {
    sortOption = { price: 1 };
  } else if (req.query.sort === "price-desc") {
    sortOption = { price: -1 };
  } else if (req.query.sort === "recently-added") {
    sortOption = { _id: -1 };
  }

  // 3. Pagination
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 6));

  // kotogulo Data Skip hobe
  const skip = (page - 1) * limit;

  // 4. Total Matching Equipment
  const total = await equipmentsCollection.countDocuments(query);

  const result = await equipmentsCollection
    .find(query)
    .sort(sortOption)
    .skip(skip)
    .limit(limit)
    .toArray();

  // 6. Total Pages
  const totalPages = Math.ceil(total / limit);

  // 7. Response
  res.send({
    success: true,
    equipments: result,
    pagination: {
      total,
      page,
      limit,
      totalPages,
    },
  });

  // console.log(result, 'all equepments')
});
app.get("/featured-equipments", async (req, res) => {
  const result = await equipmentsCollection
    .find()
    .sort({ dateEquipment: -1 })
    .limit(6)
    .toArray();
  res.send(result);
});
app.get("/category-equipments", async (req, res) => {
  const result = await equipmentsCollection.distinct("category");
  res.send(result);
});
app.get("/equipments/:id", async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await equipmentsCollection.findOne(query);
  // console.log(result);
  res.send(result);
});

// bookings related apis:
// app.post("/bookings", async (req, res) => {
//   const bookingData = req.body;
//   const result = await bookingsCollection.insertOne({
//     ...bookingData,
//     bookingStatus: "pending",
//     paymentStatus: "unpaid",
//     createdAt: new Date(),
//   });
//   console.log(result, "the booking data is");
//   res.send(result);
// });

app.post("/bookings", async (req, res) => {
  const {
    equipmentId,
    customerId,
    customerName,
    customerEmail,
    startDate,
    endDate,
    quantity,
    contactPhone,
    deliveryAddress,
    specialInstructions,
  } = req.body;

  // 1. Required field validation
  if (
    !equipmentId ||
    !customerId ||
    !startDate ||
    !endDate ||
    !quantity ||
    !contactPhone ||
    !deliveryAddress
  ) {
    return res.status(400).send({
      success: false,
      message: "Please provide all required information",
    });
  }

  // 2. Validate equipment ID
  if (!ObjectId.isValid(equipmentId)) {
    return res.status(400).send({
      success: false,
      message: "Invalid equipment ID",
    });
  }

  // 3. Find equipment
  const equipment = await equipmentsCollection.findOne({
    _id: new ObjectId(equipmentId),
  });

  if (!equipment) {
    return res.status(404).send({
      success: false,
      message: "Equipment not found",
    });
  }

  // 5. Validate quantity
  const requestedQuantity = Number(quantity);

  if (
    !Number.isInteger(requestedQuantity) ||
    requestedQuantity < 1 ||
    requestedQuantity > equipment.quantity
  ) {
    return res.status(400).send({
      success: false,
      message: "Invalid equipment quantity",
    });
  }

  // 6. Validate dates
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;

  if (!datePattern.test(startDate) || !datePattern.test(endDate)) {
    return res.status(400).send({
      success: false,
      message: "Invalid date format",
    });
  }

  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start
  ) {
    return res.status(400).send({
      success: false,
      message: "Please select valid dates",
    });
  }

  // 7. Calculate rental days
  const rentalDays = Math.round(
    (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
  );

  // 8. এক পিরিয়ডে কত দিন, তারপর ১ দিনের দাম
  const periodDays =
    equipment.rentalType === "daily"
      ? 1
      : equipment.rentalType === "weekly"
        ? 7
        : equipment.rentalType === "monthly"
          ? 30
          : 0;

  if (!periodDays) {
    return res.status(400).send({
      success: false,
      message: "Invalid rental type",
    });
  }

  const pricePerDay = Number(equipment.price) / periodDays;

  // 9. Total = ১ দিনের দাম × দিন × quantity, গোল শুধু শেষে
  const totalAmount = Number(
    (pricePerDay * rentalDays * requestedQuantity).toFixed(2),
  );
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    return res.status(400).send({
      success: false,
      message: "Invalid booking amount",
    });
  }

  // 10. Create booking object
  const bookingData = {
    equipmentId: equipment._id.toString(),
    equipmentName: equipment.name,
    ownerId: equipment.ownerId,

    customerId,
    customerName,
    customerEmail,

    startDate,
    endDate,
    rentalDays,
    quantity: requestedQuantity,

    price: Number(equipment.price),
    rentalType: equipment.rentalType,
    totalAmount,

    contactPhone,
    deliveryAddress,
    specialInstructions: specialInstructions || "",

    bookingStatus: "pending",
    paymentStatus: "unpaid",
    createdAt: new Date(),
  };

  // 11. Save to MongoDB
  const result = await bookingsCollection.insertOne(bookingData);

  res.send(result);
});
app.get("/bookings", async (req, res) => {
  const query = {};
  if (req.query.customerId) {
    query.customerId = req.query.customerId;
  }
  const result = await bookingsCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  res.send(result);
});
app.get("/bookings/:id", async (req, res) => {
  const { id } = req.params;
  const query = { _id: new ObjectId(id) };
  const booking = await bookingsCollection.findOne(query);
  res.send({
    success: true,
    booking,
  }); // object
});
// webhook pathc api:
app.patch("/bookings/:id/payment", async (req, res) => {
  try {
    // 1. গোপন চাবি মেলানো (যেন যে কেউ এই API কল করে paid করতে না পারে)
    const secret = req.headers["x-internal-secret"];
    if (!process.env.INTERNAL_API_SECRET || secret !== process.env.INTERNAL_API_SECRET) {
      return res.status(401).send({ success: false, message: "Unauthorized" });
    }

    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res
        .status(400)
        .send({ success: false, message: "Invalid booking ID" });
    }

    const { paymentIntentId } = req.body;

    // 2. unpaid থাকলেই paid করো (দুইবার আপডেট হবে না)
    const result = await bookingsCollection.updateOne(
      { _id: new ObjectId(id), paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          paymentIntentId: paymentIntentId || "",
          paidAt: new Date(),
        },
      },
    );

    res.send({ success: true, modifiedCount: result.modifiedCount });
  } catch (error) {
    console.error("Payment update error:", error);
    res.status(500).send({ success: false, message: "Something went wrong" });
  }
});

// payment related apis:
// app.post("/create-checkout-session", async (req, res) => {
//   try {
//     const { bookingId } = req.body;

//     // 1. bookingId ঠিক আছে কিনা দেখা
//     if (!bookingId || !ObjectId.isValid(bookingId)) {
//       return res.status(400).send({
//         success: false,
//         message: "Invalid booking ID",
//       });
//     }

//     // 2. Database থেকে booking খুঁজে বের করা
//     const booking = await bookingsCollection.findOne({
//       _id: new ObjectId(bookingId),
//     });

//     if (!booking) {
//       return res.status(404).send({
//         success: false,
//         message: "Booking not found",
//       });
//     }

//     // 3. আগেই পেমেন্ট হয়ে গেলে আবার নেওয়া যাবে না
//     if (booking.paymentStatus === "paid") {
//       return res.status(400).send({
//         success: false,
//         message: "This booking is already paid",
//       });
//     }

//     // 4. Stripe-এ checkout session বানানো
//     const session = await stripe.checkout.sessions.create({
//       mode: "payment",
//       line_items: [
//         {
//           price_data: {
//             currency: "usd",
//             product_data: {
//               name: booking.equipmentName,
//               description: `${booking.startDate} to ${booking.endDate} (${booking.rentalDays} days) x ${booking.quantity} item`,
//             },
//             // Stripe সেন্টে হিসাব করে, তাই ১০০ দিয়ে গুণ
//             unit_amount: Math.round(booking.totalAmount * 100),
//           },
//           quantity: 1,
//         },
//       ],
//       customer_email: booking.customerEmail,
//       metadata: {
//         bookingId: booking._id.toString(),
//       },
//       success_url: `${process.env.CLIENT_URL}/payments/success?session_id={CHECKOUT_SESSION_ID}`,
//       cancel_url: `${process.env.CLIENT_URL}/dashboard/customer/my-rentals`,
//     });

//     // 5. Stripe-এর পেমেন্ট পেজের লিংক পাঠানো
//     res.send({ success: true, url: session.url });
//   } catch (error) {
//     console.log(error);
//     res.status(500).send({ success: false, message: error.message });
//   }
// });
// app.get("/verify-payment", async (req, res) => {
//   try {
//     const { session_id } = req.query;

//     if (!session_id) {
//       return res.status(400).send({
//         success: false,
//         message: "Session ID is required",
//       });
//     }

//     // 1. Stripe থেকে session-এর তথ্য আনা
//     const session = await stripe.checkout.sessions.retrieve(session_id);

//     const isPaid = session.payment_status === "paid";
//     const bookingId = session.metadata?.bookingId;

//     // 2. পেমেন্ট হয়ে থাকলে booking "paid" করা
//     if (isPaid && bookingId && ObjectId.isValid(bookingId)) {
//       await bookingsCollection.updateOne(
//         { _id: new ObjectId(bookingId), paymentStatus: "unpaid" },
//         {
//           $set: {
//             paymentStatus: "paid",
//             paidAt: new Date(),
//             stripeSessionId: session.id,
//           },
//         }
//       );
//     }

//     // 3. Booking-এর তথ্য database থেকে আনা
//     let booking = null;

//     if (bookingId && ObjectId.isValid(bookingId)) {
//       booking = await bookingsCollection.findOne({
//         _id: new ObjectId(bookingId),
//       });
//     }

//     // 4. Client-এ শুধু দরকারি তথ্য পাঠানো
//     res.send({
//       success: true,
//       paid: isPaid,
//       amount: session.amount_total / 100,
//       email: session.customer_email,
//       sessionId: session.id,
//       booking: booking
//         ? {
//             _id: booking._id.toString(),
//             equipmentName: booking.equipmentName,
//             startDate: booking.startDate,
//             endDate: booking.endDate,
//             rentalDays: booking.rentalDays,
//             quantity: booking.quantity,
//             totalAmount: booking.totalAmount,
//             paymentStatus: booking.paymentStatus,
//             paidAt: booking.paidAt,
//           }
//         : null,
//     });
//   } catch (error) {
//     console.log(error);
//     res.status(500).send({ success: false, message: error.message });
//   }
// });

// favorites related apis:
app.post("/favorites", async (req, res) => {
  const data = req.body;
  // Check already favorite
  const existingFavorite = await favoritesCollection.findOne({
    customerId: data.customerId,
    equipmentId: data.equipmentId,
  });
  if (existingFavorite) {
    return res.status(409).send({
      success: false,
      message: "You have already added this equipment to favorites",
    });
  }
  const favoriteData = {
    ...data,
    createdAt: new Date(),
  };
  const result = await favoritesCollection.insertOne(favoriteData);
  res.send(result);
});
// already favorites ki na?!
app.get("/favorites/check", async (req, res) => {
  const { customerId, equipmentId } = req.query;

  const favorite = await favoritesCollection.findOne({
    customerId,
    equipmentId,
  });

  res.send({
    isFavorite: !!favorite,
  });
});
// show all favorites:
app.get("/favorites", async (req, res) => {
  const query = {};
  if (req.query.customerId) {
    query.customerId = req.query.customerId;
  }
  const result = await favoritesCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  res.send(result);
});
// delete favorites:
app.delete("/favorites/:id", async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await favoritesCollection.deleteOne(query);
  res.send(result);
});

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
